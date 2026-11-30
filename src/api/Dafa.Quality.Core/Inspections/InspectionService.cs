using System.Text.Json;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Notifications;
using Dafa.Quality.Core.Services;
using Dafa.Quality.Core.Templates;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Inspections;

/// <summary>
/// Inspections: start from an order (or typed in), answer the checklist, submit, and approve or
/// return (QC manager). Users see inspections of their own sites; Admin and Management see all.
/// </summary>
public sealed class InspectionService
{
    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;
    private readonly InspectionNotifier _notifier;
    private readonly IClock _clock;
    private readonly IFileStore _files;
    private readonly SupplierNotifier _supplierNotifier;

    public InspectionService(IAppDbContext db, ICurrentUser currentUser, AuditService audit, InspectionNotifier notifier, IClock clock, IFileStore files, SupplierNotifier supplierNotifier)
    {
        _files = files;
        _supplierNotifier = supplierNotifier;
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
        _notifier = notifier;
        _clock = clock;
    }

    // ----- Queries -----

    public async Task<Paged<InspectionSummaryDto>> ListAsync(InspectionQuery query, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var q = Filter(query, profile);
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderByDescending(i => i.CreatedAt).Skip((page - 1) * size).Take(size).ToListAsync(ct);
        var ids2 = rows.Select(r => r.Id).ToList();
        var defectCounts = await _db.Defects.AsNoTracking().Where(d => ids2.Contains(d.InspectionId)).GroupBy(d => d.InspectionId)
            .Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.Count, ct);
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        var names = await UserNamesAsync(rows.Select(r => (Guid?)r.InspectorId), ct);
        var supplierIds = rows.Where(r => r.SupplierId.HasValue).Select(r => r.SupplierId!.Value).Distinct().ToList();
        var suppliers = await _db.Suppliers.AsNoTracking().Where(s => supplierIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.Name, ct);
        return new Paged<InspectionSummaryDto>
        {
            Page = page,
            PageSize = size,
            Total = total,
            Items = rows.Select(i => new InspectionSummaryDto
            {
                Id = i.Id,
                Number = i.Number,
                SiteId = i.SiteId,
                SiteCode = sites.GetValueOrDefault(i.SiteId, ""),
                InspectionTypeId = i.InspectionTypeId,
                OrderKind = i.OrderKind.ToString(),
                OrderNo = i.OrderNo,
                ItemNo = i.ItemNo,
                ItemName = i.ItemName,
                SupplierName = i.SupplierId is Guid sid ? suppliers.GetValueOrDefault(sid) : null,
                CustomerName = i.CustomerName,
                TemplateName = i.TemplateName,
                LotSize = i.LotSize,
                SampleSize = i.SampleSize,
                InspectorId = i.InspectorId,
                InspectorName = names.GetValueOrDefault(i.InspectorId, ""),
                Status = i.Status.ToString(),
                Result = i.Result.ToString(),
                DefectCount = defectCounts.GetValueOrDefault(i.Id),
                Score = i.Score,
                CreatedAt = i.CreatedAt,
                SubmittedAt = i.SubmittedAt,
                ApprovedAt = i.ApprovedAt
            }).ToList()
        };
    }

    /// <summary>The inspections the user can see, filtered as the register and the CSV export ask.</summary>
    private IQueryable<Inspection> Filter(InspectionQuery query, AccessProfile profile)
    {
        var q = _db.Inspections.AsNoTracking();
        if (!profile.SeesAllSites)
        {
            var ids = profile.SiteIds.ToList();
            q = q.Where(i => ids.Contains(i.SiteId));
        }
        if (query.SiteId is Guid siteId)
        {
            q = q.Where(i => i.SiteId == siteId);
        }
        if (query.InspectionTypeId is Guid typeId)
        {
            q = q.Where(i => i.InspectionTypeId == typeId);
        }
        if (query.Mine)
        {
            q = q.Where(i => i.InspectorId == profile.UserId);
        }
        if (query.SupplierId is Guid supplierId)
        {
            q = q.Where(i => i.SupplierId == supplierId);
        }
        if (query.ProductTypeId is Guid productTypeId)
        {
            q = q.Where(i => i.ProductTypeId == productTypeId);
        }
        if (query.InspectorId is Guid inspectorId)
        {
            q = q.Where(i => i.InspectorId == inspectorId);
        }
        var statuses = (query.Status ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(s => Enum.TryParse<InspectionStatus>(s, true, out var st) ? (InspectionStatus?)st : null).Where(s => s.HasValue).Select(s => s!.Value).ToList();
        if (statuses.Count > 0)
        {
            q = q.Where(i => statuses.Contains(i.Status));
        }
        if (Enum.TryParse<InspectionResult>(query.Result ?? "", true, out var result) && result != InspectionResult.None)
        {
            q = q.Where(i => i.Result == result);
        }
        if (DateBases.IsCompleted(query.DateBasis))
        {
            // The dashboards' period: approved (or approved and closed) inspections, by approval time.
            q = q.Where(i => (i.Status == InspectionStatus.Approved || i.Status == InspectionStatus.Closed) && i.ApprovedAt != null);
            if (query.From is DateOnly from)
            {
                var start = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
                q = q.Where(i => i.ApprovedAt >= start);
            }
            if (query.To is DateOnly to)
            {
                var end = to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
                q = q.Where(i => i.ApprovedAt < end);
            }
        }
        else
        {
            if (query.From is DateOnly from)
            {
                var start = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
                q = q.Where(i => i.CreatedAt >= start);
            }
            if (query.To is DateOnly to)
            {
                var end = to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
                q = q.Where(i => i.CreatedAt < end);
            }
        }
        var text = (query.Q ?? "").Trim();
        if (text.Length > 0)
        {
            var like = "%" + text + "%";
            q = q.Where(i => EF.Functions.Like(i.Number, like) || EF.Functions.Like(i.OrderNo, like) || EF.Functions.Like(i.ItemNo, like)
                || EF.Functions.Like(i.ItemName, like) || EF.Functions.Like(i.TemplateName, like));
        }
        return q;
    }

    /// <summary>The register as CSV (semicolon-separated, UTF-8 with BOM, so Excel in DK/PL/IT opens it directly).</summary>
    public async Task<byte[]> ExportCsvAsync(InspectionQuery query, CancellationToken ct)
    {
        const int max = 10_000;
        var profile = await InternalAsync(ct);
        var rows = await Filter(query, profile).OrderByDescending(i => i.CreatedAt).Take(max).ToListAsync(ct);
        var ids = rows.Select(r => r.Id).ToList();
        var defects = await _db.Defects.AsNoTracking().Where(d => ids.Contains(d.InspectionId)).Select(d => new { d.InspectionId, d.Quantity, d.CostDkk }).ToListAsync(ct);
        var byInspection = defects.GroupBy(d => d.InspectionId).ToDictionary(g => g.Key, g => (Count: g.Count(), Quantity: g.Sum(x => x.Quantity), Cost: g.Sum(x => x.CostDkk)));
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        var types = await _db.InspectionTypes.AsNoTracking().ToDictionaryAsync(t => t.Id, t => t.Name, ct);
        var names = await UserNamesAsync(rows.Select(r => (Guid?)r.InspectorId).Concat(rows.Select(r => r.ApprovedById)), ct);
        var supplierIds = rows.Where(r => r.SupplierId.HasValue).Select(r => r.SupplierId!.Value).Distinct().ToList();
        var suppliers = await _db.Suppliers.AsNoTracking().Where(s => supplierIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.Name, ct);

        var sb = new System.Text.StringBuilder();
        static string Cell(string? v)
        {
            v ??= "";
            // Neutralise spreadsheet formulas and quote when needed.
            if (v.Length > 0 && "=+-@\t\r".Contains(v[0]))
            {
                v = "'" + v;
            }
            return v.IndexOfAny(new[] { ';', '"', '\n', '\r' }) >= 0 ? "\"" + v.Replace("\"", "\"\"") + "\"" : v;
        }
        static string Num(decimal v) => v.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
        static string Time(DateTime? t) => t?.ToString("yyyy-MM-dd HH:mm", System.Globalization.CultureInfo.InvariantCulture) ?? "";
        sb.AppendLine(string.Join(';', new[] { "Number", "Site", "Inspection type", "Status", "Result", "Computed result", "Order kind", "Order", "Item no", "Item name", "Supplier", "Customer", "Checklist", "Checklist version", "Lot size", "Sample size", "Defects", "Defect quantity", "Cost of poor quality (DKK)", "Score (%)", "Inspector", "Created (UTC)", "Submitted (UTC)", "Approved (UTC)", "Approved by", "Override comment" }));
        foreach (var i in rows)
        {
            var d = byInspection.GetValueOrDefault(i.Id);
            sb.AppendLine(string.Join(';', new[]
            {
                Cell(i.Number), Cell(sites.GetValueOrDefault(i.SiteId)), Cell(types.GetValueOrDefault(i.InspectionTypeId)), i.Status.ToString(), Label(i.Result), Label(i.ComputedResult),
                i.OrderKind.ToString(), Cell(i.OrderNo), Cell(i.ItemNo), Cell(i.ItemName), Cell(i.SupplierId is Guid sid ? suppliers.GetValueOrDefault(sid) : null), Cell(i.CustomerName),
                Cell(i.TemplateName), i.TemplateVersion.ToString(System.Globalization.CultureInfo.InvariantCulture), Num(i.LotSize), Num(i.SampleSize),
                d.Count.ToString(System.Globalization.CultureInfo.InvariantCulture), Num(d.Quantity), Num(Math.Round(d.Cost, 2)), i.Score is decimal score ? score.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) : "",
                Cell(names.GetValueOrDefault(i.InspectorId)), Time(i.CreatedAt), Time(i.SubmittedAt), Time(i.ApprovedAt), Cell(i.ApprovedById is Guid aid ? names.GetValueOrDefault(aid) : null), Cell(i.OverrideComment)
            }));
        }
        var bom = System.Text.Encoding.UTF8.GetPreamble();
        return bom.Concat(System.Text.Encoding.UTF8.GetBytes(sb.ToString())).ToArray();
    }

    public async Task<InspectionDto> GetAsync(Guid id, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var inspection = await FindVisibleAsync(id, profile, ct);
        return await ToDtoAsync(inspection, profile, ct);
    }

    // ----- Create -----

    public async Task<InspectionDto> CreateAsync(CreateInspectionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        Guard.Require(profile.Has(AppRole.Inspector) || profile.Has(AppRole.ProductionUser) || profile.Has(AppRole.QcManager) || profile.IsAdmin,
            "You cannot start inspections.");
        var v = new Validator();
        var type = await _db.InspectionTypes.AsNoTracking().FirstOrDefaultAsync(t => t.Id == input.InspectionTypeId && t.IsActive, ct);
        v.Require(type is not null, "inspectionTypeId", "Choose an inspection type.");
        var template = await _db.Templates.AsNoTracking().FirstOrDefaultAsync(t => t.Id == input.TemplateId && t.Status == TemplateStatus.Published, ct);
        v.Require(template is not null, "templateId", "Choose a published checklist.");
        if (template is not null && type is not null)
        {
            v.Require(TemplateService.Ids(template.InspectionTypeIds).Contains(type.Id), "templateId", "This checklist is not for this inspection type.");
        }
        v.ThrowIfInvalid();

        var inspection = new Inspection
        {
            Id = Guid.NewGuid(),
            InspectionTypeId = type!.Id,
            TemplateId = template!.Id,
            TemplateFamilyId = template.FamilyId,
            TemplateVersion = template.Version,
            TemplateName = template.Name,
            InspectorId = profile.UserId,
            Status = InspectionStatus.InProgress,
            CreatedAt = _clock.UtcNow,
            UpdatedAt = _clock.UtcNow
        };
        decimal defaultLot = 0;
        if (input.OrderId is Guid orderId)
        {
            var order = await _db.Orders.AsNoTracking().FirstOrDefaultAsync(o => o.Id == orderId, ct) ?? throw new NotFoundException("The order was not found.");
            Guard.Require(profile.CanSeeSite(order.SiteId), "You do not have access to this site.");
            if (type.OrderKind != OrderKind.None && order.Kind != type.OrderKind)
            {
                v.Add("orderId", type.OrderKind == OrderKind.Purchase ? "Choose a purchase order for this inspection type." : "Choose a production order for this inspection type.");
                v.ThrowIfInvalid();
            }
            inspection.SiteId = order.SiteId;
            inspection.OrderId = order.Id;
            inspection.OrderKind = order.Kind;
            inspection.OrderNo = order.OrderNo;
            inspection.ItemNo = order.ItemNo;
            inspection.ItemName = order.ItemName;
            inspection.CustomerName = order.CustomerName;
            if (!string.IsNullOrWhiteSpace(order.ProductTypeCode))
            {
                var code = order.ProductTypeCode.Trim().ToUpperInvariant();
                inspection.ProductTypeId = await _db.ProductTypes.Where(p => p.Code == code).Select(p => (Guid?)p.Id).FirstOrDefaultAsync(ct);
            }
            if (!string.IsNullOrWhiteSpace(order.SupplierNumber))
            {
                inspection.SupplierId = await _db.Suppliers.Where(s => s.Number == order.SupplierNumber).Select(s => (Guid?)s.Id).FirstOrDefaultAsync(ct);
            }
            defaultLot = order.Quantity;
        }
        else
        {
            v.Require(input.SiteId is not null, "siteId", "Choose the site.");
            v.Require(!string.IsNullOrWhiteSpace(input.OrderNo), "orderNo", "Give the order number.");
            v.Require((input.OrderNo ?? "").Trim().Length <= 64, "orderNo", "Order number can be at most 64 characters.");
            v.Require((input.ItemNo ?? "").Trim().Length <= 64, "itemNo", "Item number can be at most 64 characters.");
            v.Require((input.ItemName ?? "").Trim().Length <= 300, "itemName", "Item name can be at most 300 characters.");
            v.ThrowIfInvalid();
            Guard.Require(profile.CanSeeSite(input.SiteId!.Value), "You do not have access to this site.");
            Guard.Require(await _db.Sites.AnyAsync(s => s.Id == input.SiteId && s.IsActive, ct), "Unknown site.");
            inspection.SiteId = input.SiteId!.Value;
            inspection.OrderKind = OrderKind.None;
            inspection.OrderNo = (input.OrderNo ?? "").Trim();
            inspection.ItemNo = (input.ItemNo ?? "").Trim();
            inspection.ItemName = (input.ItemName ?? "").Trim();
            inspection.CustomerName = string.IsNullOrWhiteSpace(input.CustomerName) ? null : input.CustomerName.Trim();
            if (input.SupplierId is Guid supplierId)
            {
                v.Require(await _db.Suppliers.AnyAsync(s => s.Id == supplierId, ct), "supplierId", "Unknown supplier.");
                inspection.SupplierId = supplierId;
            }
        }
        if (inspection.ProductTypeId is null && !string.IsNullOrWhiteSpace(inspection.ItemNo))
        {
            // Release 4: the item master knows the product type when the order (or a typed-in order) does not.
            var itemNo = inspection.ItemNo;
            var code = await _db.Items.AsNoTracking().Where(x => x.Number == itemNo && x.ProductTypeCode != null).Select(x => x.ProductTypeCode).FirstOrDefaultAsync(ct);
            if (!string.IsNullOrWhiteSpace(code))
            {
                var upper = code.Trim().ToUpperInvariant();
                inspection.ProductTypeId = await _db.ProductTypes.Where(p => p.Code == upper).Select(p => (Guid?)p.Id).FirstOrDefaultAsync(ct);
            }
        }
        var lot = input.LotSize ?? defaultLot;
        var settings = TemplateService.SamplingOf(template);
        v.Require(lot >= 0 && lot <= 100_000_000, "lotSize", "Lot size must be between 0 and 100,000,000.");
        v.Require(settings.Method == "None" || lot >= 1, "lotSize", "Give the lot size: the checklist samples from it.");
        v.ThrowIfInvalid();
        ApplyLot(inspection, settings, lot);
        // Release 4 (P05): bound measurements take the limits of the product type's specification,
        // copied now so later changes to the specification do not alter this inspection.
        var content = TemplateContent.Parse(template.ContentJson);
        var productType = inspection.ProductTypeId is Guid ptId ? await _db.ProductTypes.AsNoTracking().FirstOrDefaultAsync(p => p.Id == ptId, ct) : null;
        var specification = MasterData.SpecificationService.Apply(content, productType, _clock.UtcNow);
        inspection.TemplateSnapshotJson = JsonSerializer.Serialize(new TemplateSnapshot { Content = content, Sampling = settings, Specification = specification }, TemplateContent.Json);
        inspection.ComputedResult = InspectionResult.Pass;
        inspection.Result = InspectionResult.None;

        for (var attempt = 1; ; attempt++)
        {
            inspection.Number = await NextNumberAsync(ct);
            _db.Inspections.Add(inspection);
            _audit.Record("Inspection", inspection.Id, "Created", $"Inspection {inspection.Number} started ({inspection.TemplateName} v{inspection.TemplateVersion}).");
            try
            {
                await _db.SaveChangesAsync(ct);
                break;
            }
            catch (DbUpdateException) when (attempt < 3)
            {
                // Two inspections took the same number at once: take the next one.
                _db.DiscardChanges();
            }
        }
        return await ToDtoAsync(inspection, profile, ct);
    }

    private async Task<string> NextNumberAsync(CancellationToken ct)
    {
        var year = _clock.UtcNow.Year;
        var key = "QC-" + year;
        var seq = await _db.Sequences.FirstOrDefaultAsync(s => s.Key == key, ct);
        if (seq is null)
        {
            seq = new NumberSequence { Id = Guid.NewGuid(), Key = key, Last = 0 };
            _db.Sequences.Add(seq);
        }
        seq.Last++;
        return $"QC-{year}-{seq.Last:D5}";
    }

    private static void ApplyLot(Inspection inspection, SamplingSettingsDto settings, decimal lot)
    {
        inspection.LotSize = lot;
        var plan = SamplingCalculator.Compute(settings, (int)Math.Min(int.MaxValue, Math.Ceiling(lot)));
        inspection.SampleSize = plan.SampleSize ?? 0;
        inspection.SamplingPlanJson = JsonSerializer.Serialize(plan, TemplateContent.Json);
    }

    // ----- Answer, update, submit -----

    public async Task<InspectionDto> AnswerAsync(Guid id, string itemId, AnswerInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var inspection = await FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanEdit(inspection, profile), "This inspection cannot be changed now.");
        var snapshot = Snapshot(inspection);
        var item = snapshot.Content.AllItems.FirstOrDefault(i => i.Id == itemId) ?? throw new NotFoundException("The checklist item was not found.");

        var v = new Validator();
        var given = AnswerOutcome.None;
        if (!string.IsNullOrWhiteSpace(input.Outcome))
        {
            v.Require(Enum.TryParse(input.Outcome, true, out given), "outcome", "Outcome must be Pass, Fail, NotApplicable or None.");
        }
        v.Require(given != AnswerOutcome.NotApplicable || !item.Required || item.Type is ItemTypes.PassFail or ItemTypes.YesNo, "outcome", "This item must be answered.");
        var choices = (input.Choices ?? new List<string>()).Distinct().ToList();
        v.Require(choices.All(c => item.Choices.Any(x => x.Id == c)), "choices", "Unknown choice.");
        v.Require(item.Type is not (ItemTypes.SingleChoice or ItemTypes.YesNo) || choices.Count <= 1, "choices", "Choose one option.");
        v.Require((input.TextValue ?? "").Length <= 4000, "textValue", "Text can be at most 4000 characters.");
        v.Require((input.Comment ?? "").Length <= 2000, "comment", "Comment can be at most 2000 characters.");
        var number = ItemTypes.IsNumeric(item.Type) ? input.NumberValue : null;
        if (number is decimal value)
        {
            CheckNumber(item, value, v);
        }
        var textValue = string.IsNullOrWhiteSpace(input.TextValue) ? null : input.TextValue.Trim();
        if (item.Type == ItemTypes.Date && textValue is not null)
        {
            v.Require(DateOnly.TryParseExact(textValue, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out _), "textValue", "Give a date (yyyy-mm-dd).");
        }
        if (item.Type == ItemTypes.Time && textValue is not null)
        {
            v.Require(TimeOnly.TryParseExact(textValue, "HH:mm", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out _), "textValue", "Give a time (hh:mm).");
        }
        v.ThrowIfInvalid();

        var hasPhoto = await _db.Photos.AnyAsync(p => p.InspectionId == id && p.ItemId == itemId, ct);
        var hasSignature = await _db.Signatures.AnyAsync(s => s.InspectionId == id && s.ItemId == itemId, ct);
        var outcome = InspectionRules.Evaluate(item, given, number, textValue, choices, hasPhoto, hasSignature);
        var answer = await _db.Answers.FirstOrDefaultAsync(a => a.InspectionId == id && a.ItemId == itemId, ct);
        var empty = outcome == AnswerOutcome.None && number is null && textValue is null && choices.Count == 0 && string.IsNullOrWhiteSpace(input.Comment);
        if (empty)
        {
            if (answer is not null)
            {
                _db.Answers.Remove(answer);
            }
        }
        else
        {
            if (answer is null)
            {
                answer = new InspectionAnswer { Id = Guid.NewGuid(), InspectionId = id, ItemId = itemId };
                _db.Answers.Add(answer);
            }
            answer.Outcome = outcome;
            answer.NumberValue = number;
            answer.TextValue = item.Type is ItemTypes.Text or ItemTypes.Date or ItemTypes.Time ? textValue : null;
            answer.Choices = choices.Count == 0 ? null : "|" + string.Join("|", choices) + "|";
            answer.Comment = string.IsNullOrWhiteSpace(input.Comment) ? null : input.Comment.Trim();
            answer.AnsweredAt = _clock.UtcNow;
            answer.AnsweredById = profile.UserId;
        }
        await _db.SaveChangesAsync(ct);
        await RecomputeAsync(inspection, ct);
        await NotifyRulesAsync(inspection, snapshot, profile, ct);
        return await ToDtoAsync(inspection, profile, ct);
    }

    /// <summary>A number fits the item: a whole count, a star or button of the scale, or a slider step.</summary>
    private static void CheckNumber(TemplateItem item, decimal value, Validator v)
    {
        v.Require(Math.Abs(value) <= 1_000_000_000m, "numberValue", "The number is too large.");
        switch (item.Type)
        {
            case ItemTypes.Counter:
                v.Require(value >= 0 && value == decimal.Truncate(value), "numberValue", "Count whole units (0 or more).");
                break;
            case ItemTypes.Rating:
            case ItemTypes.Scale:
            case ItemTypes.Slider:
                var (min, max) = ItemTypes.Range(item);
                var step = item.Type == ItemTypes.Slider ? item.Step ?? 1 : 1;
                v.Require(value >= min && value <= max && step > 0 && (value - min) % step == 0, "numberValue", "Choose a value on the scale.");
                break;
        }
    }

    /// <summary>
    /// Release 4 (P10): rules that apply and notify someone send their notification once per
    /// inspection (the notification's key), even when the answer goes back and forth.
    /// </summary>
    private async Task NotifyRulesAsync(Inspection inspection, TemplateSnapshot snapshot, AccessProfile profile, CancellationToken ct)
    {
        var answers = await _db.Answers.AsNoTracking().Where(a => a.InspectionId == inspection.Id).ToListAsync(ct);
        var facts = answers.ToDictionary(a => a.ItemId, AnswerFacts.Of);
        var state = InspectionRules.State(snapshot.Content, facts);
        var sent = 0;
        foreach (var (item, rule) in state.ActiveRules.Where(x => x.Rule.NotifyUserIds.Count > 0 || x.Rule.NotifyRoles.Count > 0))
        {
            var answer = answers.FirstOrDefault(a => a.ItemId == item.Id);
            var dto = answer is null ? null : new AnswerDto { Outcome = answer.Outcome.ToString(), NumberValue = answer.NumberValue, TextValue = answer.TextValue, Choices = (answer.Choices ?? "").Split('|', StringSplitOptions.RemoveEmptyEntries).ToList() };
            sent += await _notifier.RuleAppliedAsync(inspection, item, rule, lang => Reports.AnswerText.FormatOrOutcome(item, dto, lang), profile, ct);
        }
        if (sent > 0)
        {
            _audit.Record("Inspection", inspection.Id, "Checklist alert", $"Inspection {inspection.Number}: a checklist rule notified {(sent == 1 ? "1 person" : sent + " people")}.");
            await _db.SaveChangesAsync(ct);
        }
    }

    public async Task<InspectionDto> UpdateAsync(Guid id, InspectionUpdateInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var inspection = await FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanEdit(inspection, profile), "This inspection cannot be changed now.");
        CheckVersion(inspection, input.Version);
        var settings = Snapshot(inspection).Sampling;
        var v = new Validator();
        v.Require(input.LotSize >= 0 && input.LotSize <= 100_000_000, "lotSize", "Lot size must be between 0 and 100,000,000.");
        v.Require(settings.Method == "None" || input.LotSize >= 1, "lotSize", "Give the lot size: the checklist samples from it.");
        v.Require((input.Comment ?? "").Length <= 4000, "comment", "Comment can be at most 4000 characters.");
        v.ThrowIfInvalid();
        if (input.LotSize != inspection.LotSize)
        {
            ApplyLot(inspection, settings, input.LotSize);
        }
        inspection.Comment = string.IsNullOrWhiteSpace(input.Comment) ? null : input.Comment.Trim();
        inspection.UpdatedAt = _clock.UtcNow;
        await _db.SaveChangesAsync(ct);
        await RecomputeAsync(inspection, ct);
        return await ToDtoAsync(inspection, profile, ct);
    }

    public async Task<InspectionDto> SubmitAsync(Guid id, VersionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var inspection = await FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanEdit(inspection, profile), "This inspection cannot be submitted now.");
        CheckVersion(inspection, input.Version);
        var dto = await ToDtoAsync(inspection, profile, ct);
        if (dto.Missing.Count > 0)
        {
            var v = new Validator();
            foreach (var m in dto.Missing)
            {
                v.Add("answers", m);
            }
            v.ThrowIfInvalid();
        }
        var type = await _db.InspectionTypes.AsNoTracking().FirstAsync(t => t.Id == inspection.InspectionTypeId, ct);
        var now = _clock.UtcNow;
        inspection.SubmittedAt = now;
        inspection.UpdatedAt = now;
        inspection.ReturnComment = null;
        inspection.Result = inspection.ComputedResult;
        if (type.RequiresApproval)
        {
            inspection.Status = InspectionStatus.Submitted;
            await _notifier.SubmittedAsync(inspection, profile, ct);
        }
        else
        {
            inspection.Status = InspectionStatus.Approved;
            inspection.ApprovedAt = now;
            if (inspection.Result == InspectionResult.Fail)
            {
                await _notifier.FailedAsync(inspection, profile, ct);
            }
        }
        _audit.Record("Inspection", inspection.Id, "Submitted", $"Inspection {inspection.Number} submitted, result {Label(inspection.Result)}.");
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(inspection, profile, ct);
    }

    // ----- Share with the supplier (R3) -----

    /// <summary>
    /// Releases an approved inspection of a supplier's delivery to that supplier's users (or takes
    /// it back). QC managers of the site and admins. The supplier's users are notified on release.
    /// </summary>
    public async Task<InspectionDto> ShareAsync(Guid id, ShareInspectionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var inspection = await FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanShare(inspection, profile), "Only a QC manager of the site can share an approved inspection with its supplier.");
        CheckVersion(inspection, input.Version);
        var supplierName = await _db.Suppliers.AsNoTracking().Where(s => s.Id == inspection.SupplierId).Select(s => s.Name).FirstOrDefaultAsync(ct) ?? "";
        if (input.Shared && inspection.SharedWithSupplierAt is null)
        {
            var now = _clock.UtcNow;
            inspection.SharedWithSupplierAt = now;
            inspection.SharedWithSupplierById = profile.UserId;
            inspection.UpdatedAt = now;
            _audit.Record("Inspection", inspection.Id, "Shared with supplier", $"Inspection {inspection.Number} shared with the supplier {supplierName}.");
            await _supplierNotifier.InspectionSharedAsync(inspection, profile.UserId, ct);
            await _db.SaveChangesAsync(ct);
        }
        else if (!input.Shared && inspection.SharedWithSupplierAt is not null)
        {
            inspection.SharedWithSupplierAt = null;
            inspection.SharedWithSupplierById = null;
            inspection.UpdatedAt = _clock.UtcNow;
            _audit.Record("Inspection", inspection.Id, "Sharing withdrawn", $"Inspection {inspection.Number} is no longer shared with the supplier {supplierName}.");
            await _db.SaveChangesAsync(ct);
        }
        return await ToDtoAsync(inspection, profile, ct);
    }

    /// <summary>An approved (final) inspection with a supplier, by a QC manager of its site or an admin.</summary>
    public static bool CanShare(Inspection i, AccessProfile p) =>
        i.SupplierId is not null
        && i.Status is InspectionStatus.Approved or InspectionStatus.Closed
        && p.CanSeeSite(i.SiteId)
        && (p.Has(AppRole.QcManager) || p.IsAdmin);

    // ----- Approve, return, delete -----

    public async Task<InspectionDto> ApproveAsync(Guid id, ApproveInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var inspection = await FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanApprove(inspection, profile), "Only a QC manager of the site can approve this inspection.");
        CheckVersion(inspection, input.Version);
        var v = new Validator();
        var result = inspection.ComputedResult;
        if (!string.IsNullOrWhiteSpace(input.Result))
        {
            v.Require(Enum.TryParse(input.Result, true, out result) && result != InspectionResult.None, "result", "Result must be Pass, ConditionalPass or Fail.");
        }
        v.Require(result == inspection.ComputedResult || !string.IsNullOrWhiteSpace(input.Comment), "comment", "Explain why the result differs from the computed result.");
        v.Require((input.Comment ?? "").Length <= 2000, "comment", "Comment can be at most 2000 characters.");
        v.ThrowIfInvalid();
        var now = _clock.UtcNow;
        inspection.Status = InspectionStatus.Approved;
        inspection.Result = result;
        inspection.OverrideComment = string.IsNullOrWhiteSpace(input.Comment) ? null : input.Comment.Trim();
        inspection.ApprovedAt = now;
        inspection.ApprovedById = profile.UserId;
        inspection.UpdatedAt = now;
        var overridden = result != inspection.ComputedResult ? $" (computed {Label(inspection.ComputedResult)})" : "";
        _audit.Record("Inspection", inspection.Id, "Approved", $"Inspection {inspection.Number} approved as {Label(result)}{overridden}.");
        await _notifier.ApprovedAsync(inspection, profile, ct);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(inspection, profile, ct);
    }

    public async Task<InspectionDto> ReturnAsync(Guid id, ReturnInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var inspection = await FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanApprove(inspection, profile), "Only a QC manager of the site can return this inspection.");
        CheckVersion(inspection, input.Version);
        var v = new Validator();
        v.RequireText(input.Comment, "comment", "Comment", 2000);
        v.ThrowIfInvalid();
        inspection.Status = InspectionStatus.Returned;
        inspection.ReturnComment = input.Comment.Trim();
        inspection.ReturnCount++;
        inspection.UpdatedAt = _clock.UtcNow;
        _audit.Record("Inspection", inspection.Id, "Returned", $"Inspection {inspection.Number} returned: {inspection.ReturnComment}");
        await _notifier.ReturnedAsync(inspection, profile, ct);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(inspection, profile, ct);
    }

    public async Task DeleteAsync(Guid id, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var inspection = await FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanEdit(inspection, profile) && inspection.SubmittedAt is null, "Only an inspection that was never submitted can be deleted.");
        _db.Answers.RemoveRange(await _db.Answers.Where(a => a.InspectionId == id).ToListAsync(ct));
        _db.Defects.RemoveRange(await _db.Defects.Where(a => a.InspectionId == id).ToListAsync(ct));
        var photos = await _db.Photos.Where(a => a.InspectionId == id).ToListAsync(ct);
        var signatures = await _db.Signatures.Where(a => a.InspectionId == id).ToListAsync(ct);
        _db.Photos.RemoveRange(photos);
        _db.Signatures.RemoveRange(signatures);
        _db.Inspections.Remove(inspection);
        _audit.Record("Inspection", id, "Deleted", $"Inspection {inspection.Number} deleted before submission.");
        await _db.SaveChangesAsync(ct);
        var keys = photos.Select(p => p.FileKey).Concat(photos.Where(p => p.AnnotatedFileKey != null).Select(p => p.AnnotatedFileKey!)).Concat(signatures.Select(s => s.FileKey));
        foreach (var key in keys)
        {
            try
            {
                await _files.DeleteAsync(key, ct);
            }
            catch (Exception) when (!ct.IsCancellationRequested)
            {
                // Rows are gone; a stray file is harmless.
            }
        }
    }

    // ----- Shared -----

    /// <summary>Recomputes the result after answers or defects changed. Called by the defect and photo services too.</summary>
    public async Task RecomputeAsync(Inspection inspection, CancellationToken ct)
    {
        var snapshot = Snapshot(inspection);
        var plan = Plan(inspection);
        var answers = await _db.Answers.AsNoTracking().Where(a => a.InspectionId == inspection.Id).ToListAsync(ct);
        var defects = await _db.Defects.AsNoTracking().Where(d => d.InspectionId == inspection.Id).ToListAsync(ct);
        var assessment = InspectionRules.Assess(snapshot, plan, answers, defects);
        var score = assessment.Score?.Percent;
        if (assessment.Result != inspection.ComputedResult || score != inspection.Score)
        {
            inspection.ComputedResult = assessment.Result;
            inspection.Score = score;
            inspection.UpdatedAt = _clock.UtcNow;
            await _db.SaveChangesAsync(ct);
        }
    }

    public static TemplateSnapshot Snapshot(Inspection i)
    {
        var snapshot = JsonSerializer.Deserialize<TemplateSnapshot>(i.TemplateSnapshotJson, TemplateContent.Json) ?? new TemplateSnapshot();
        snapshot.Content = (snapshot.Content ?? new TemplateContent()).Normalize();
        return snapshot;
    }

    public static SamplingResultDto Plan(Inspection i) => JsonSerializer.Deserialize<SamplingResultDto>(i.SamplingPlanJson, TemplateContent.Json) ?? new SamplingResultDto();

    public static string Label(InspectionResult r) => r switch
    {
        InspectionResult.Pass => "Pass",
        InspectionResult.ConditionalPass => "Conditional pass",
        InspectionResult.Fail => "Fail",
        _ => "None"
    };

    public static bool CanEdit(Inspection i, AccessProfile p) =>
        i.Status is InspectionStatus.InProgress or InspectionStatus.Returned or InspectionStatus.Draft
        && p.CanSeeSite(i.SiteId)
        && (i.InspectorId == p.UserId || p.Has(AppRole.QcManager) || p.IsAdmin);

    public static bool CanApprove(Inspection i, AccessProfile p) =>
        i.Status == InspectionStatus.Submitted && p.CanSeeSite(i.SiteId) && (p.Has(AppRole.QcManager) || p.IsAdmin);

    public async Task<Inspection> FindVisibleAsync(Guid id, AccessProfile profile, CancellationToken ct, bool track = false)
    {
        var query = track ? _db.Inspections : _db.Inspections.AsNoTracking();
        var inspection = await query.FirstOrDefaultAsync(i => i.Id == id, ct);
        if (inspection is null || !profile.CanSeeSite(inspection.SiteId))
        {
            throw new NotFoundException("The inspection was not found.");
        }
        return inspection;
    }

    public async Task<AccessProfile> InternalAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(!profile.IsExternal, "Inspections are internal.");
        return profile;
    }

    public static void CheckVersion(Inspection inspection, Guid version)
    {
        if (version != inspection.Version)
        {
            throw new ConflictException("Someone else changed this inspection. Reload to see the latest version.", ProblemTypes.Stale);
        }
    }

    private async Task<Dictionary<Guid, string>> UserNamesAsync(IEnumerable<Guid?> ids, CancellationToken ct)
    {
        var list = ids.Where(x => x.HasValue).Select(x => x!.Value).Distinct().ToList();
        return list.Count == 0
            ? new Dictionary<Guid, string>()
            : await _db.Users.AsNoTracking().Where(u => list.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Name, ct);
    }

    public async Task<InspectionDto> ToDtoAsync(Inspection i, AccessProfile profile, CancellationToken ct)
    {
        var snapshot = Snapshot(i);
        var plan = Plan(i);
        var answers = await _db.Answers.AsNoTracking().Where(a => a.InspectionId == i.Id).ToListAsync(ct);
        var defects = await _db.Defects.AsNoTracking().Where(d => d.InspectionId == i.Id).OrderBy(d => d.CreatedAt).ToListAsync(ct);
        var photos = await _db.Photos.AsNoTracking().Where(p => p.InspectionId == i.Id).OrderBy(p => p.UploadedAt).ToListAsync(ct);
        var signatures = await _db.Signatures.AsNoTracking().Where(s => s.InspectionId == i.Id).OrderBy(s => s.SignedAt).ToListAsync(ct);
        var site = await _db.Sites.AsNoTracking().FirstAsync(s => s.Id == i.SiteId, ct);
        var type = await _db.InspectionTypes.AsNoTracking().FirstOrDefaultAsync(t => t.Id == i.InspectionTypeId, ct);
        var supplierName = i.SupplierId is Guid sid ? await _db.Suppliers.Where(s => s.Id == sid).Select(s => s.Name).FirstOrDefaultAsync(ct) : null;
        var names = await UserNamesAsync(answers.Select(a => (Guid?)a.AnsweredById).Concat(defects.Select(d => (Guid?)d.CreatedById))
            .Concat(photos.Select(p => (Guid?)p.UploadedById)).Append(i.InspectorId).Append(i.ApprovedById).Append(i.SharedWithSupplierById), ct);
        var facts = answers.ToDictionary(a => a.ItemId, AnswerFacts.Of);
        var assessment = InspectionRules.Assess(snapshot, plan, facts, defects);
        var counts = assessment.Counts;
        var itemsWithPhotos = photos.Where(p => p.ItemId != null).Select(p => p.ItemId!).ToHashSet();
        var editable = CanEdit(i, profile);
        return new InspectionDto
        {
            Id = i.Id,
            Number = i.Number,
            SiteId = i.SiteId,
            SiteCode = site.Code,
            Currency = site.Currency,
            InspectionTypeId = i.InspectionTypeId,
            RequiresApproval = type?.RequiresApproval ?? true,
            OrderId = i.OrderId,
            OrderKind = i.OrderKind.ToString(),
            OrderNo = i.OrderNo,
            ItemNo = i.ItemNo,
            ItemName = i.ItemName,
            ProductTypeId = i.ProductTypeId,
            SupplierId = i.SupplierId,
            SupplierName = supplierName,
            CustomerName = i.CustomerName,
            TemplateId = i.TemplateId,
            TemplateName = i.TemplateName,
            TemplateVersion = i.TemplateVersion,
            Content = snapshot.Content,
            Sampling = plan,
            LotSize = i.LotSize,
            SampleSize = i.SampleSize,
            InspectorId = i.InspectorId,
            InspectorName = names.GetValueOrDefault(i.InspectorId, ""),
            Status = i.Status.ToString(),
            ComputedResult = i.ComputedResult.ToString(),
            Result = i.Result.ToString(),
            OverrideComment = i.OverrideComment,
            Comment = i.Comment,
            ReturnComment = i.ReturnComment,
            CreatedAt = i.CreatedAt,
            SubmittedAt = i.SubmittedAt,
            ApprovedAt = i.ApprovedAt,
            ApprovedByName = i.ApprovedById is Guid aid ? names.GetValueOrDefault(aid) : null,
            SharedWithSupplierAt = i.SharedWithSupplierAt,
            SharedWithSupplierByName = i.SharedWithSupplierById is Guid shid ? names.GetValueOrDefault(shid) : null,
            Version = i.Version,
            Answers = answers.Select(a => new AnswerDto
            {
                ItemId = a.ItemId,
                Outcome = a.Outcome.ToString(),
                NumberValue = a.NumberValue,
                TextValue = a.TextValue,
                Choices = (a.Choices ?? "").Split('|', StringSplitOptions.RemoveEmptyEntries).ToList(),
                Comment = a.Comment,
                AnsweredAt = a.AnsweredAt,
                AnsweredByName = names.GetValueOrDefault(a.AnsweredById, "")
            }).ToList(),
            Defects = defects.Select(d => ToDto(d, names)).ToList(),
            Photos = photos.Select(p => new PhotoDto
            {
                Id = p.Id,
                ItemId = p.ItemId,
                DefectId = p.DefectId,
                Caption = p.Caption,
                Annotated = p.AnnotatedFileKey != null,
                AnnotationsJson = p.AnnotationsJson,
                DeviceTakenAt = p.DeviceTakenAt,
                UploadedAt = p.UploadedAt,
                UploadedByName = names.GetValueOrDefault(p.UploadedById, "")
            }).ToList(),
            Signatures = signatures.Select(s => new SignatureDto { Id = s.Id, ItemId = s.ItemId, Name = s.Name, SignedAt = s.SignedAt }).ToList(),
            Counts = counts,
            Score = assessment.Score,
            HiddenItemIds = assessment.State.HiddenItems.ToList(),
            HiddenSectionIds = assessment.State.HiddenSections.ToList(),
            PhotoRequiredItemIds = assessment.State.PhotoRequired.ToList(),
            CommentRequiredItemIds = assessment.State.CommentRequired.ToList(),
            Specification = snapshot.Specification is { } spec
                ? new InspectionSpecDto { ProductTypeCode = spec.ProductTypeCode, Revision = spec.Revision, RevisionDate = spec.RevisionDate, CopiedAt = spec.CopiedAt }
                : null,
            Missing = InspectionRules.Missing(snapshot, assessment.State, facts, itemsWithPhotos),
            Can = new InspectionPermissionsDto
            {
                CanEdit = editable,
                CanSubmit = editable,
                CanApprove = CanApprove(i, profile),
                CanDelete = editable && i.SubmittedAt is null,
                CanShare = CanShare(i, profile)
            }
        };
    }

    public static DefectDto ToDto(Defect d, IReadOnlyDictionary<Guid, string> names) => new()
    {
        Id = d.Id,
        InspectionId = d.InspectionId,
        DefectTypeId = d.DefectTypeId,
        SupplierId = d.SupplierId,
        ItemId = d.ItemId,
        Description = d.Description,
        Severity = d.Severity.ToString(),
        Quantity = d.Quantity,
        Disposition = d.Disposition.ToString(),
        Hours = d.Hours,
        HourlyRate = d.HourlyRate,
        MaterialQuantity = d.MaterialQuantity,
        MaterialUnitPrice = d.MaterialUnitPrice,
        MaterialAmount = d.MaterialAmount,
        Currency = d.Currency,
        CostTotal = d.CostTotal,
        CostDkk = d.CostDkk,
        CreatedAt = d.CreatedAt,
        CreatedByName = names.GetValueOrDefault(d.CreatedById, "")
    };
}
