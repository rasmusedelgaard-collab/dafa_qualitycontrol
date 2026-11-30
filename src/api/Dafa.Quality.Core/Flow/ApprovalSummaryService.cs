using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Inspections;

namespace Dafa.Quality.Core.Flow;

/// <summary>
/// How much waits for the signed-in user's decision (Release 4, P22): first approvals, second
/// approvals, concessions and NCR reviews. Feeds the navigation badge and My work.
/// </summary>
public sealed class ApprovalSummaryService
{
    private readonly InspectionService _inspections;
    private readonly ConcessionService _concessions;
    private readonly NcrService _ncrs;
    private readonly Documents.DocumentService _documents;

    public ApprovalSummaryService(InspectionService inspections, ConcessionService concessions, NcrService ncrs, Documents.DocumentService documents)
    {
        _documents = documents;
        _inspections = inspections;
        _concessions = concessions;
        _ncrs = ncrs;
    }

    public async Task<ApprovalSummaryDto> GetAsync(CancellationToken ct)
    {
        var profile = await _inspections.InternalAsync(ct);
        var dto = new ApprovalSummaryDto();
        if (profile.IsAdmin || profile.Has(AppRole.QcManager))
        {
            dto.Inspections = await _inspections.CountAsync(new InspectionQuery { Status = "Submitted" }, ct);
        }
        // Counts only (Release 4, E1): this is polled every minute by every open app.
        dto.SecondApprovals = await _inspections.CountAsync(new InspectionQuery { SecondApprovalForMe = true }, ct);
        dto.Concessions = await _concessions.CountAsync(new ConcessionQuery { WaitingForMe = true }, ct);
        dto.NcrReviews = await _ncrs.CountAsync(new NcrQuery { ReviewByMe = true }, ct);
        if (Documents.DocumentService.CanSeeLibrary(profile) && (profile.IsAdmin || profile.Has(AppRole.QcManager)))
        {
            dto.Documents = (await _documents.SummaryAsync(ct)).WaitingForMe;
        }
        return dto;
    }
}
