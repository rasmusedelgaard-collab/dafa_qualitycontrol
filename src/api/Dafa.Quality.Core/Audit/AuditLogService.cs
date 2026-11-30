using System.Globalization;
using System.Text;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Audit;

/// <summary>
/// Settings › Audit log (admins only): search, filters, paging and CSV export. Read-only: there is
/// no way to change or delete audit events through the API; only the retention job removes events
/// past their retention period (see <see cref="IAppDbContext.AllowAuditMaintenance"/>).
/// </summary>
public sealed class AuditLogService
{
    public const int MaxExportRows = 10_000;
    /// <summary>
    /// Release 4 (B9): the screen lists the last 30 days (today and the 30 days before). Older events
    /// stay in the database and come out of the CSV export, which takes any date range.
    /// </summary>
    public const int ScreenDays = 30;

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;

    public AuditLogService(IAppDbContext db, ICurrentUser currentUser, AuditService audit)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
    }

    private async Task RequireAdminAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsAdmin, "Only administrators can read the audit log.");
    }

    public async Task<Paged<AuditEventDto>> ListAsync(AuditQuery query, CancellationToken ct)
    {
        await RequireAdminAsync(ct);
        var page = Math.Max(1, query.Page);
        var pageSize = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        var earliest = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(-ScreenDays);
        if (query.From is null || query.From < earliest)
        {
            query.From = earliest;
        }
        var filtered = await FilterAsync(query, ct);
        var total = await filtered.CountAsync(ct);
        var rows = await filtered.OrderByDescending(a => a.At).ThenByDescending(a => a.Id).Skip((page - 1) * pageSize).Take(pageSize).ToListAsync(ct);
        return new Paged<AuditEventDto>
        {
            Total = total,
            Page = page,
            PageSize = pageSize,
            Items = await ToDtosAsync(rows, ct)
        };
    }

    /// <summary>The values the filters offer.</summary>
    public async Task<AuditOptionsDto> OptionsAsync(CancellationToken ct)
    {
        await RequireAdminAsync(ct);
        var actions = await _db.AuditEvents.AsNoTracking().Select(a => a.Action).Distinct().ToListAsync(ct);
        var types = await _db.AuditEvents.AsNoTracking().Select(a => a.EntityType).Distinct().ToListAsync(ct);
        var users = await _db.Users.AsNoTracking().Select(u => new { u.Id, u.Name, u.IsExternal, u.IsActive }).ToListAsync(ct);
        return new AuditOptionsDto
        {
            Actions = actions.Where(a => a.Length > 0).OrderBy(a => a, StringComparer.OrdinalIgnoreCase).ToList(),
            EntityTypes = types.Where(t => t.Length > 0).OrderBy(t => t, StringComparer.OrdinalIgnoreCase).ToList(),
            Users = users
                .OrderBy(u => u.Name, StringComparer.OrdinalIgnoreCase)
                .Select(u => new AuditOptionDto { Value = u.Id.ToString(), Label = u.Name + (u.IsExternal ? " (supplier)" : "") + (u.IsActive ? "" : " (inactive)") })
                .ToList()
        };
    }

    /// <summary>
    /// The filtered log as CSV, newest first: semicolon-separated UTF-8 with BOM, formula-safe
    /// cells, times in UTC, at most <see cref="MaxExportRows"/> rows. The export itself is audited.
    /// </summary>
    public async Task<byte[]> ExportCsvAsync(AuditQuery query, CancellationToken ct)
    {
        await RequireAdminAsync(ct);
        var filtered = await FilterAsync(query, ct);
        var total = await filtered.CountAsync(ct);
        var rows = await filtered.OrderByDescending(a => a.At).ThenByDescending(a => a.Id).Take(MaxExportRows).ToListAsync(ct);
        var items = await ToDtosAsync(rows, ct);
        var sb = new StringBuilder();
        sb.Append(string.Join(';', new[] { "Time (UTC)", "User", "Site", "Entity type", "Entity", "Entity id", "Action", "Details", "Changes" })).Append("\r\n");
        foreach (var a in items)
        {
            var changes = string.Join(" | ", a.Changes.Select(c => $"{c.Field}: {c.Before ?? "–"} → {c.After ?? "–"}"));
            sb.Append(string.Join(';', new[]
            {
                a.At.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture),
                Cell(a.UserName), Cell(a.SiteCode), Cell(a.EntityType), Cell(a.EntityLabel),
                a.EntityId?.ToString() ?? "", Cell(a.Action), Cell(a.Text), Cell(changes)
            })).Append("\r\n");
        }
        _audit.Record("AuditLog", null, "Exported", $"Audit log exported: {items.Count} of {total} events{Describe(query)}.", Array.Empty<AuditChange>());
        await _db.SaveChangesAsync(ct);
        var bom = Encoding.UTF8.GetPreamble();
        return bom.Concat(Encoding.UTF8.GetBytes(sb.ToString())).ToArray();
    }

    /// <summary>A CSV cell: cells starting with = + - @ (or a tab/return) get a leading ' so spreadsheets do not run them as formulas.</summary>
    internal static string Cell(string? value)
    {
        var v = value ?? "";
        if (v.Length > 0 && "=+-@\t\r".Contains(v[0]))
        {
            v = "'" + v;
        }
        return v.IndexOfAny(new[] { ';', '"', '\n', '\r' }) >= 0 ? "\"" + v.Replace("\"", "\"\"") + "\"" : v;
    }

    private static string Describe(AuditQuery q)
    {
        var parts = new List<string>();
        if (q.From is not null) parts.Add("from " + q.From.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
        if (q.To is not null) parts.Add("to " + q.To.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
        if (q.UserId is not null) parts.Add("user " + q.UserId);
        if (!string.IsNullOrWhiteSpace(q.Action)) parts.Add("action " + q.Action.Trim());
        if (!string.IsNullOrWhiteSpace(q.EntityType)) parts.Add("entity type " + q.EntityType.Trim());
        if (q.EntityId is not null) parts.Add("entity " + q.EntityId);
        if (!string.IsNullOrWhiteSpace(q.Reference)) parts.Add("reference " + q.Reference.Trim());
        if (q.SiteId is not null) parts.Add("site " + q.SiteId);
        if (!string.IsNullOrWhiteSpace(q.Q)) parts.Add("text " + q.Q.Trim());
        return parts.Count == 0 ? "" : " (" + string.Join(", ", parts) + ")";
    }

    private async Task<IQueryable<AuditEvent>> FilterAsync(AuditQuery q, CancellationToken ct)
    {
        var query = _db.AuditEvents.AsNoTracking().AsQueryable();
        if (q.From is DateOnly from)
        {
            var start = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            query = query.Where(a => a.At >= start);
        }
        if (q.To is DateOnly to)
        {
            var end = to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            query = query.Where(a => a.At < end);
        }
        if (q.UserId is Guid userId)
        {
            query = query.Where(a => a.UserId == userId);
        }
        if (!string.IsNullOrWhiteSpace(q.Action))
        {
            var action = q.Action.Trim();
            query = query.Where(a => a.Action == action);
        }
        if (!string.IsNullOrWhiteSpace(q.EntityType))
        {
            var type = q.EntityType.Trim();
            query = query.Where(a => a.EntityType == type);
        }
        if (q.EntityId is Guid entityId)
        {
            query = query.Where(a => a.EntityId == entityId);
        }
        if (q.SiteId is Guid siteId)
        {
            query = query.Where(a => a.SiteId == siteId);
        }
        if (!string.IsNullOrWhiteSpace(q.Reference))
        {
            var reference = q.Reference.Trim();
            if (reference.Length > 64)
            {
                reference = reference.Substring(0, 64);
            }
            if (Guid.TryParse(reference, out var guid))
            {
                query = query.Where(a => a.EntityId == guid);
            }
            else
            {
                // Inspection and CAPA numbers (QC-2026-00012, CAPA-2026-00003), also a part of one;
                // events of entities that no longer exist still mention the number in their text.
                var upper = reference.ToUpperInvariant();
                var ids = new List<Guid?>();
                ids.AddRange(await _db.Inspections.AsNoTracking().Where(i => i.Number.Contains(upper)).Select(i => (Guid?)i.Id).Take(500).ToListAsync(ct));
                ids.AddRange(await _db.Capas.AsNoTracking().Where(c => c.Number.Contains(upper)).Select(c => (Guid?)c.Id).Take(500).ToListAsync(ct));
                query = query.Where(a => ids.Contains(a.EntityId) || a.Text.Contains(reference));
            }
        }
        if (!string.IsNullOrWhiteSpace(q.Q))
        {
            var text = q.Q.Trim();
            if (text.Length > 200)
            {
                text = text.Substring(0, 200);
            }
            query = query.Where(a => a.Text.Contains(text) || a.UserName.Contains(text) || a.Action.Contains(text));
        }
        return query;
    }

    private async Task<List<AuditEventDto>> ToDtosAsync(List<AuditEvent> rows, CancellationToken ct)
    {
        List<Guid> IdsOf(string type) => rows.Where(a => a.EntityType == type && a.EntityId != null).Select(a => a.EntityId!.Value).Distinct().ToList();
        var labels = new Dictionary<(string, Guid), string>();
        void Add(string type, IEnumerable<(Guid Id, string Label)> found)
        {
            foreach (var (id, label) in found)
            {
                labels[(type, id)] = label;
            }
        }

        var inspectionIds = IdsOf("Inspection");
        if (inspectionIds.Count > 0)
        {
            Add("Inspection", (await _db.Inspections.AsNoTracking().Where(i => inspectionIds.Contains(i.Id)).Select(i => new { i.Id, i.Number }).ToListAsync(ct)).Select(x => (x.Id, x.Number)));
        }
        var capaIds = IdsOf("Capa");
        if (capaIds.Count > 0)
        {
            Add("Capa", (await _db.Capas.AsNoTracking().Where(c => capaIds.Contains(c.Id)).Select(c => new { c.Id, c.Number }).ToListAsync(ct)).Select(x => (x.Id, x.Number)));
        }
        var templateIds = IdsOf("Template");
        if (templateIds.Count > 0)
        {
            Add("Template", (await _db.Templates.AsNoTracking().Where(t => templateIds.Contains(t.Id)).Select(t => new { t.Id, t.Name, t.Version }).ToListAsync(ct)).Select(x => (x.Id, $"{x.Name} v{x.Version}")));
        }
        var userIds = IdsOf("User");
        if (userIds.Count > 0)
        {
            Add("User", (await _db.Users.AsNoTracking().Where(u => userIds.Contains(u.Id)).Select(u => new { u.Id, u.Name }).ToListAsync(ct)).Select(x => (x.Id, x.Name)));
        }
        var supplierIds = IdsOf("Supplier");
        if (supplierIds.Count > 0)
        {
            Add("Supplier", (await _db.Suppliers.AsNoTracking().Where(s => supplierIds.Contains(s.Id)).Select(s => new { s.Id, s.Number, s.Name }).ToListAsync(ct)).Select(x => (x.Id, $"{x.Number} {x.Name}")));
        }
        var typeIds = IdsOf("InspectionType");
        if (typeIds.Count > 0)
        {
            Add("InspectionType", (await _db.InspectionTypes.AsNoTracking().Where(t => typeIds.Contains(t.Id)).Select(t => new { t.Id, t.Name }).ToListAsync(ct)).Select(x => (x.Id, x.Name)));
        }
        var productTypeIds = IdsOf("ProductType");
        if (productTypeIds.Count > 0)
        {
            Add("ProductType", (await _db.ProductTypes.AsNoTracking().Where(t => productTypeIds.Contains(t.Id)).Select(t => new { t.Id, t.Code, t.Name }).ToListAsync(ct)).Select(x => (x.Id, $"{x.Code} {x.Name}")));
        }
        var defectTypeIds = IdsOf("DefectType");
        if (defectTypeIds.Count > 0)
        {
            Add("DefectType", (await _db.DefectTypes.AsNoTracking().Where(t => defectTypeIds.Contains(t.Id)).Select(t => new { t.Id, t.Code, t.Name }).ToListAsync(ct)).Select(x => (x.Id, $"{x.Code} {x.Name}")));
        }
        var categoryIds = IdsOf("DefectCategory");
        if (categoryIds.Count > 0)
        {
            Add("DefectCategory", (await _db.DefectCategories.AsNoTracking().Where(t => categoryIds.Contains(t.Id)).Select(t => new { t.Id, t.Name }).ToListAsync(ct)).Select(x => (x.Id, x.Name)));
        }
        var documentIds = IdsOf("Document");
        if (documentIds.Count > 0)
        {
            Add("Document", (await _db.Documents.AsNoTracking().Where(d => documentIds.Contains(d.Id)).Select(d => new { d.Id, d.Number, d.Title }).ToListAsync(ct)).Select(x => (x.Id, $"{x.Number} {x.Title}")));
        }
        // Release 4, batch H.
        var complaintIds = IdsOf("Complaint");
        if (complaintIds.Count > 0)
        {
            Add("Complaint", (await _db.Complaints.AsNoTracking().Where(c => complaintIds.Contains(c.Id)).Select(c => new { c.Id, c.Number }).ToListAsync(ct)).Select(x => (x.Id, x.Number)));
        }
        var selfInspectionIds = IdsOf("SupplierInspection");
        if (selfInspectionIds.Count > 0)
        {
            Add("SupplierInspection", (await _db.SupplierInspections.AsNoTracking().Where(c => selfInspectionIds.Contains(c.Id)).Select(c => new { c.Id, c.Number }).ToListAsync(ct)).Select(x => (x.Id, x.Number)));
        }
        // Release 4, batch I.
        var keyIds = IdsOf("ReportingApiKey");
        if (keyIds.Count > 0)
        {
            Add("ReportingApiKey", (await _db.ReportingApiKeys.AsNoTracking().Where(k => keyIds.Contains(k.Id)).Select(k => new { k.Id, k.Name, k.Prefix }).ToListAsync(ct)).Select(x => (x.Id, $"{x.Name} ({x.Prefix})")));
        }
        var sites = await _db.Sites.AsNoTracking().Select(s => new { s.Id, s.Code }).ToListAsync(ct);
        var siteCodes = sites.ToDictionary(s => s.Id, s => s.Code);
        foreach (var site in sites)
        {
            labels[("Site", site.Id)] = site.Code;
        }

        return rows.Select(a =>
        {
            string? label = null;
            var exists = a.EntityId is Guid id && labels.TryGetValue((a.EntityType, id), out label);
            return new AuditEventDto
            {
                Id = a.Id,
                At = a.At,
                UserId = a.UserId,
                UserName = a.UserName,
                EntityType = a.EntityType,
                EntityId = a.EntityId,
                EntityLabel = label,
                EntityExists = exists,
                SiteId = a.SiteId,
                SiteCode = a.SiteId is Guid sid && siteCodes.TryGetValue(sid, out var code) ? code : null,
                Action = a.Action,
                Text = a.Text,
                Changes = AuditChange.Parse(a.Changes).Select(c => new AuditChangeDto { Field = c.Field, Before = c.Before, After = c.After }).ToList()
            };
        }).ToList();
    }
}
