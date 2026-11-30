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
            dto.Inspections = (await _inspections.ListAsync(new InspectionQuery { Status = "Submitted", Page = 1, PageSize = 1 }, ct)).Total;
        }
        dto.SecondApprovals = (await _inspections.ListAsync(new InspectionQuery { SecondApprovalForMe = true, Page = 1, PageSize = 1 }, ct)).Total;
        dto.Concessions = (await _concessions.ListAsync(new ConcessionQuery { WaitingForMe = true, Page = 1, PageSize = 1 }, ct)).Total;
        dto.NcrReviews = (await _ncrs.ListAsync(new NcrQuery { ReviewByMe = true, Page = 1, PageSize = 1 }, ct)).Total;
        if (Documents.DocumentService.CanSeeLibrary(profile) && (profile.IsAdmin || profile.Has(AppRole.QcManager)))
        {
            dto.Documents = (await _documents.SummaryAsync(ct)).WaitingForMe;
        }
        return dto;
    }
}
