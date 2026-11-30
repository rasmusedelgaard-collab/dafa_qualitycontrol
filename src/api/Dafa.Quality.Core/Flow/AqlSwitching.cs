using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Templates;

namespace Dafa.Quality.Core.Flow;

/// <summary>A switch caused by a lot, with the reason in English (audit and history).</summary>
public sealed record SwitchOutcome(AqlSeverity Before, AqlSeverity After, bool BecameDiscontinued, string? Reason)
{
    public bool Switched => Before != After;
}

/// <summary>
/// Release 4 (P06): the switching rules of ISO 2859-1:1999 clause 9 for one supplier, product type
/// and inspection type, as pure functions on <see cref="AqlSwitchState"/> (no database), so the
/// standard's examples can be tested directly.
/// <list type="bullet">
/// <item>Normal → tightened: 2 lots not accepted within 5 or fewer consecutive lots (9.3.1).</item>
/// <item>Tightened → normal: 5 consecutive lots accepted on tightened inspection (9.3.2).</item>
/// <item>Normal → reduced: switching score at least 30, production steady, and reduced inspection
/// approved for the inspection type (9.3.3).</item>
/// <item>Reduced → normal: a lot not accepted, or production irregular (9.3.4).</item>
/// <item>Discontinue: 5 lots not accepted (cumulative) while on tightened inspection (9.4). The app
/// keeps tightened inspection and shows a warning; an admin resumes by an override.</item>
/// </list>
/// Only original inspections count (re-inspections after rework or sorting do not), in the order
/// they are completed.
/// </summary>
public static class AqlSwitching
{
    public const int ReducedScore = 30;
    public const int Window = 5;

    /// <summary>
    /// The change of the switching score for an accepted lot on normal inspection (9.3.3.2), or
    /// null when the score is reset to 0. For each major/minor plan: with Ac 2 or more, +3 when the
    /// nonconforming count would also have been accepted at one AQL step tighter, otherwise reset;
    /// with Ac 0 or 1, +2. Several plans: any reset resets, else the smallest increase.
    /// A lot that is not accepted always resets.
    /// </summary>
    public static int? ScoreIncrement(SamplingResultDto plan, IReadOnlyList<SeverityCountDto> counts, bool accepted)
    {
        if (!accepted)
        {
            return null;
        }
        var plans = plan.Plans.Where(p => p.Severity != "Critical").ToList();
        if (plans.Count == 0)
        {
            return 2;
        }
        var increments = new List<int>();
        foreach (var p in plans)
        {
            var found = counts.FirstOrDefault(c => c.Severity == p.Severity)?.Found ?? 0m;
            if (p.Accept >= 2)
            {
                var tighter = Aql.AcceptOneStepTighter(p.CodeLetter, p.Aql);
                if (tighter is int ac && found <= ac)
                {
                    increments.Add(3);
                }
                else
                {
                    return null;
                }
            }
            else if (found <= p.Accept)
            {
                increments.Add(2);
            }
            else
            {
                return null;
            }
        }
        return increments.Min();
    }

    /// <summary>Applies one completed lot to the state and switches when a rule says so.</summary>
    public static SwitchOutcome Apply(AqlSwitchState s, bool accepted, int? increment, DateTime at, bool reducedAllowed, int maxGapDays)
    {
        var before = s.Severity;
        var gap = s.LastLotAt is DateTime last && (at - last).TotalDays > maxGapDays;
        var becameDiscontinued = false;
        string? reason = null;
        s.LotCount++;
        switch (s.Severity)
        {
            case AqlSeverity.Normal:
            {
                var recent = (s.RecentLots ?? "") + (accepted ? "A" : "R");
                s.RecentLots = recent.Length > Window ? recent[^Window..] : recent;
                s.SwitchingScore = accepted && increment is int inc ? s.SwitchingScore + inc : 0;
                if (s.RecentLots.Count(c => c == 'R') >= 2)
                {
                    reason = $"2 of the last {s.RecentLots.Length} lots were not accepted.";
                    To(s, AqlSeverity.Tightened);
                }
                else if (s.SwitchingScore >= ReducedScore && reducedAllowed && !gap)
                {
                    reason = $"Switching score {s.SwitchingScore} (30 or more), production steady and reduced inspection approved.";
                    To(s, AqlSeverity.Reduced);
                }
                break;
            }
            case AqlSeverity.Tightened:
                if (accepted)
                {
                    s.TightenedAccepted++;
                }
                else
                {
                    s.TightenedAccepted = 0;
                    s.TightenedRejected++;
                }
                if (s.TightenedAccepted >= Window)
                {
                    reason = "5 consecutive lots were accepted on tightened inspection.";
                    To(s, AqlSeverity.Normal);
                }
                else if (s.TightenedRejected >= Window && !s.Discontinued)
                {
                    s.Discontinued = true;
                    becameDiscontinued = true;
                    reason = "5 lots were not accepted on tightened inspection: discontinue inspection until the supplier has improved.";
                }
                break;
            case AqlSeverity.Reduced:
                if (!accepted)
                {
                    reason = "A lot was not accepted on reduced inspection.";
                    To(s, AqlSeverity.Normal);
                }
                else if (gap)
                {
                    reason = $"Production irregular: more than {maxGapDays} days since the previous lot.";
                    To(s, AqlSeverity.Normal);
                }
                else if (!reducedAllowed)
                {
                    reason = "Reduced inspection is no longer approved for this inspection type.";
                    To(s, AqlSeverity.Normal);
                }
                break;
        }
        s.LastLotAt = at;
        return new SwitchOutcome(before, s.Severity, becameDiscontinued, reason);
    }

    /// <summary>Moves the state to a severity and starts its counters again.</summary>
    public static void To(AqlSwitchState s, AqlSeverity severity)
    {
        s.Severity = severity;
        s.RecentLots = "";
        s.SwitchingScore = 0;
        s.TightenedAccepted = 0;
        s.TightenedRejected = 0;
        s.Discontinued = false;
    }
}
