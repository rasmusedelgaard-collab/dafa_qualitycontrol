namespace Dafa.Quality.Core.Templates;

/// <summary>One single sampling plan: inspect <see cref="SampleSize"/> units, accept the lot with at
/// most <see cref="Accept"/> nonconforming units, reject it from <see cref="Reject"/>.</summary>
public sealed record SamplingPlan(string CodeLetter, int SampleSize, int Accept, int Reject);

/// <summary>
/// ISO 2859-1 single sampling, general inspection levels I, II and III, normal, tightened and
/// reduced inspection (Table I for the code letter, Tables II-A, II-B and II-C for the plans).
/// <para>
/// Reduced inspection (Release 4, P06) follows ISO 2859-1:1999 Table II-C: the sample is the one
/// of the code letter two rows earlier (2 for A to C), and the acceptance and rejection numbers are
/// those of normal inspection for that sample size (in the 1999 edition Re = Ac + 1, the "gap" of
/// earlier editions is gone). It is therefore read from the normal table two rows up.
/// </para>
/// <para>
/// The master tables are diagonal: along each row the acceptance numbers follow a fixed sequence,
/// shifted by one column per code letter. A cell is therefore found from (row + column), and the
/// arrows ("use the first plan below/above") are followed to the nearest row with numbers. The
/// table AQL values covered are 0.010 to 10 (percent nonconforming).
/// </para>
/// </summary>
public static class Aql
{
    public static readonly decimal[] AqlValues =
    {
        0.010m, 0.015m, 0.025m, 0.040m, 0.065m, 0.10m, 0.15m, 0.25m, 0.40m, 0.65m, 1.0m, 1.5m, 2.5m, 4.0m, 6.5m, 10m
    };

    private const string Letters = "ABCDEFGHJKLMNPQRS";
    private static readonly int[] SampleSizes = { 2, 3, 5, 8, 13, 20, 32, 50, 80, 125, 200, 315, 500, 800, 1250, 2000, 3150 };

    // Table I: upper lot size bound and code letter index for levels I, II, III.
    private static readonly (int MaxLot, int I, int II, int III)[] TableI =
    {
        (8, 0, 0, 1), (15, 0, 1, 2), (25, 1, 2, 3), (50, 2, 3, 4), (90, 2, 4, 5), (150, 3, 5, 6),
        (280, 4, 6, 7), (500, 5, 7, 8), (1200, 6, 8, 9), (3200, 7, 9, 10), (10000, 8, 10, 11),
        (35000, 9, 11, 12), (150000, 10, 12, 13), (500000, 11, 13, 14), (int.MaxValue, 12, 14, 15)
    };

    // Cells along a row from the 0/1 cell onwards. null = arrow up; -1 = arrow down.
    private static readonly (int Ac, int Re)?[] NormalRun =
    {
        (0, 1), null, (-1, -1), (1, 2), (2, 3), (3, 4), (5, 6), (7, 8), (10, 11), (14, 15), (21, 22)
    };

    private static readonly (int Ac, int Re)?[] TightenedRun =
    {
        (0, 1), (-1, -1), (1, 2), (2, 3), (3, 4), (5, 6), (8, 9), (12, 13), (18, 19)
    };

    public static bool IsTableValue(decimal aql) => AqlValues.Contains(aql);

    /// <summary>Code letter (A..R) for a lot size and general inspection level (I, II or III).</summary>
    public static char CodeLetter(int lotSize, string level)
    {
        if (lotSize < 2)
        {
            lotSize = 2;
        }
        var row = TableI.First(r => lotSize <= r.MaxLot);
        var index = (level ?? "II").Trim().ToUpperInvariant() switch
        {
            "I" => row.I,
            "III" => row.III,
            _ => row.II
        };
        return Letters[index];
    }

    /// <summary>The plan for a lot, level, AQL and severity of inspection. The sample size is capped at
    /// the lot size (then every unit is inspected, with the same acceptance numbers).</summary>
    public static SamplingPlan Plan(int lotSize, string level, decimal aql, bool tightened = false) =>
        Plan(lotSize, level, aql, tightened ? Domain.AqlSeverity.Tightened : Domain.AqlSeverity.Normal);

    /// <summary>The plan for a lot, level, AQL and severity (normal, tightened or reduced).</summary>
    public static SamplingPlan Plan(int lotSize, string level, decimal aql, Domain.AqlSeverity severity)
    {
        var column = Array.IndexOf(AqlValues, aql);
        if (column < 0)
        {
            throw new ArgumentOutOfRangeException(nameof(aql), "AQL must be one of the ISO 2859-1 table values from 0.010 to 10.");
        }
        var letter = Letters.IndexOf(CodeLetter(lotSize, level));
        var tightened = severity == Domain.AqlSeverity.Tightened;
        var reduced = severity == Domain.AqlSeverity.Reduced;
        // Reduced: the normal table, two rows up (the reduced sample of letter X is the normal sample of X-2).
        var shift = reduced ? 2 : 0;
        var row = Math.Max(0, letter - shift);
        var startRow = row;
        var run = tightened ? TightenedRun : NormalRun;
        // Column of the 0/1 cell in row A: 6.5 (index 14) for normal; one step right of 10 for tightened.
        var zeroColumn = tightened ? 16 : 14;
        var lastRow = tightened ? 16 : reduced ? 13 : 15;

        var direction = 0;
        for (var guard = 0; guard < 40; guard++)
        {
            var k = column + row - zeroColumn;
            (int Ac, int Re)? cell = k < 0 ? (-1, -1) : k < run.Length ? run[k] : null;
            if (cell is { Ac: >= 0 } plan)
            {
                var n = Math.Min(SampleSizes[row], Math.Max(lotSize, 1));
                var code = reduced ? (row == startRow ? Letters[letter] : Letters[Math.Min(row + shift, Letters.Length - 1)]) : Letters[row];
                return new SamplingPlan(code.ToString(), n, plan.Ac, plan.Re);
            }
            var step = cell is null ? -1 : 1;
            if (direction != 0 && step != direction)
            {
                step = direction; // an arrow pointing back the way we came: keep going (edge of the table)
            }
            if (row + step < 0 || row + step > lastRow)
            {
                step = -step;
            }
            direction = step;
            row += step;
        }
        throw new InvalidOperationException("No sampling plan found.");
    }

    /// <summary>
    /// Release 4 (P06): the acceptance number of normal inspection one AQL step tighter, for the
    /// same code letter (the "would the lot have been accepted at a tighter AQL" test of the
    /// switching score). Null when there is no tighter value or the cell is an arrow.
    /// </summary>
    public static int? AcceptOneStepTighter(string codeLetter, decimal aql)
    {
        var column = Array.IndexOf(AqlValues, aql);
        var row = Letters.IndexOf(string.IsNullOrEmpty(codeLetter) ? '?' : codeLetter[0]);
        if (column <= 0 || row < 0)
        {
            return null;
        }
        var k = column - 1 + row - 14;
        if (k < 0 || k >= NormalRun.Length)
        {
            return null;
        }
        return NormalRun[k] is { Ac: >= 0 } cell ? cell.Ac : null;
    }
}
