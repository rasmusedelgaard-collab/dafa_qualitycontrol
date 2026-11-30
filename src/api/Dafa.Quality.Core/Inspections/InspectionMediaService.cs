using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Dafa.Quality.Core.Templates;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Inspections;

/// <summary>A file sent by the browser.</summary>
public sealed record UploadedFile(Stream Content, string ContentType, long Length);

/// <summary>
/// Photos (with annotations) and signatures of an inspection. Files go to the file store
/// (local disk on the test site, Blob storage on Azure); rows keep the key and the time stamps.
/// A photo or signature on a Photo/Signature item answers that item.
/// </summary>
public sealed class InspectionMediaService
{
    /// <summary>Request limit of the photo endpoints: the highest upload size an admin can set (Settings › General).</summary>
    public const long MaxPhotoBytes = Settings.GeneralSettingsService.CeilingMb * 1024L * 1024L;
    public const int MaxSignatureBytes = 512 * 1024;
    public const int MaxPhotosPerInspection = 200;

    private readonly IAppDbContext _db;
    private readonly IFileStore _files;
    private readonly InspectionService _inspections;
    private readonly IClock _clock;
    private readonly AuditService _audit;
    private readonly Settings.GeneralSettingsService _general;

    public InspectionMediaService(IAppDbContext db, IFileStore files, InspectionService inspections, IClock clock, AuditService audit, Settings.GeneralSettingsService general)
    {
        _general = general;
        _db = db;
        _files = files;
        _inspections = inspections;
        _clock = clock;
        _audit = audit;
    }

    public async Task<InspectionDto> AddPhotoAsync(Guid id, PhotoUploadInput input, UploadedFile file, CancellationToken ct)
    {
        var (profile, inspection, snapshot) = await EditableAsync(id, ct);
        var v = new Validator();
        var type = await SniffImageAsync(file, v);
        var max = await _general.MaxUploadBytesAsync(ct);
        v.Require(file.Length <= max, "file", Settings.GeneralSettingsService.TooLarge("photo", max));
        v.Require(input.ItemId is null || snapshot.Content.AllItems.Any(i => i.Id == input.ItemId), "itemId", "The checklist item was not found.");
        v.Require((input.Caption ?? "").Length <= 500, "caption", "Caption can be at most 500 characters.");
        if (input.DefectId is Guid defectId)
        {
            v.Require(await _db.Defects.AnyAsync(d => d.Id == defectId && d.InspectionId == id, ct), "defectId", "The defect was not found.");
        }
        v.Require(await _db.Photos.CountAsync(p => p.InspectionId == id, ct) < MaxPhotosPerInspection, "file", $"An inspection can have at most {MaxPhotosPerInspection} photos.");
        v.ThrowIfInvalid();

        var key = await _files.SaveAsync($"inspections/{id:N}", type == "image/png" ? "photo.png" : type == "image/webp" ? "photo.webp" : "photo.jpg", type!, file.Content, ct);
        _db.Photos.Add(new InspectionPhoto
        {
            Id = Guid.NewGuid(),
            InspectionId = id,
            ItemId = input.ItemId,
            DefectId = input.DefectId,
            FileKey = key,
            ContentType = type!,
            Size = file.Length,
            Caption = string.IsNullOrWhiteSpace(input.Caption) ? null : input.Caption.Trim(),
            DeviceTakenAt = input.DeviceTakenAt?.ToUniversalTime(),
            UploadedAt = _clock.UtcNow,
            UploadedById = profile.UserId
        });
        _audit.Record("Inspection", inspection.Id, "Photo added", $"Photo added to {inspection.Number}{Place(input.ItemId, input.DefectId)}.");
        await _db.SaveChangesAsync(ct);
        await SyncMediaAnswerAsync(inspection, snapshot, input.ItemId, profile, ct);
        return await _inspections.ToDtoAsync(inspection, profile, ct);
    }

    /// <summary>Stores the drawing (JSON, so it can be edited again) and the flattened image used in reports.</summary>
    public async Task<InspectionDto> AnnotatePhotoAsync(Guid id, Guid photoId, string? annotationsJson, UploadedFile? flattened, CancellationToken ct)
    {
        var (profile, inspection, _) = await EditableAsync(id, ct);
        var photo = await _db.Photos.FirstOrDefaultAsync(p => p.Id == photoId && p.InspectionId == id, ct) ?? throw new NotFoundException("The photo was not found.");
        var v = new Validator();
        v.Require((annotationsJson ?? "").Length <= 200_000, "annotationsJson", "The drawing is too large.");
        string? type = null;
        if (flattened is not null)
        {
            type = await SniffImageAsync(flattened, v);
            var max = await _general.MaxUploadBytesAsync(ct);
            v.Require(flattened.Length <= max, "file", Settings.GeneralSettingsService.TooLarge("photo", max));
        }
        v.ThrowIfInvalid();

        var old = photo.AnnotatedFileKey;
        if (flattened is null || string.IsNullOrWhiteSpace(annotationsJson))
        {
            photo.AnnotatedFileKey = null;
            photo.AnnotationsJson = null;
        }
        else
        {
            photo.AnnotatedFileKey = await _files.SaveAsync($"inspections/{id:N}", type == "image/png" ? "annotated.png" : "annotated.jpg", type!, flattened.Content, ct);
            photo.AnnotationsJson = annotationsJson;
        }
        _audit.Record("Inspection", inspection.Id, photo.AnnotatedFileKey is null ? "Photo drawing removed" : "Photo drawn on",
            $"{(photo.AnnotatedFileKey is null ? "Drawing removed from" : "Drawing saved on")} a photo of {inspection.Number}{Place(photo.ItemId, photo.DefectId)}.");
        await _db.SaveChangesAsync(ct);
        if (old is not null)
        {
            await DeleteFileQuietlyAsync(old, ct);
        }
        return await _inspections.ToDtoAsync(inspection, profile, ct);
    }

    public async Task<InspectionDto> DeletePhotoAsync(Guid id, Guid photoId, CancellationToken ct)
    {
        var (profile, inspection, snapshot) = await EditableAsync(id, ct);
        var photo = await _db.Photos.FirstOrDefaultAsync(p => p.Id == photoId && p.InspectionId == id, ct) ?? throw new NotFoundException("The photo was not found.");
        _db.Photos.Remove(photo);
        _audit.Record("Inspection", inspection.Id, "Photo removed", $"Photo removed from {inspection.Number}{Place(photo.ItemId, photo.DefectId)} (uploaded {photo.UploadedAt:yyyy-MM-dd HH:mm} UTC).");
        await _db.SaveChangesAsync(ct);
        await DeleteFileQuietlyAsync(photo.FileKey, ct);
        if (photo.AnnotatedFileKey is not null)
        {
            await DeleteFileQuietlyAsync(photo.AnnotatedFileKey, ct);
        }
        await SyncMediaAnswerAsync(inspection, snapshot, photo.ItemId, profile, ct);
        return await _inspections.ToDtoAsync(inspection, profile, ct);
    }

    /// <summary>The photo file (annotated version when asked for and present), for anyone who can see the inspection.</summary>
    public async Task<(Stream Content, string ContentType)> OpenPhotoAsync(Guid id, Guid photoId, bool annotated, CancellationToken ct)
    {
        var profile = await _inspections.InternalAsync(ct);
        await _inspections.FindVisibleAsync(id, profile, ct);
        var photo = await _db.Photos.AsNoTracking().FirstOrDefaultAsync(p => p.Id == photoId && p.InspectionId == id, ct) ?? throw new NotFoundException("The photo was not found.");
        var key = annotated && photo.AnnotatedFileKey is not null ? photo.AnnotatedFileKey : photo.FileKey;
        var type = key == photo.FileKey ? photo.ContentType : key.EndsWith(".png", StringComparison.OrdinalIgnoreCase) ? "image/png" : "image/jpeg";
        return (await _files.OpenAsync(key, ct), type);
    }

    public async Task<InspectionDto> AddSignatureAsync(Guid id, SignatureInput input, CancellationToken ct)
    {
        var (profile, inspection, snapshot) = await EditableAsync(id, ct);
        var v = new Validator();
        var item = input.ItemId is null ? null : snapshot.Content.AllItems.FirstOrDefault(i => i.Id == input.ItemId);
        v.Require(input.ItemId is null || item is not null, "itemId", "The checklist item was not found.");
        var name = string.IsNullOrWhiteSpace(input.Name) ? profile.Name : input.Name.Trim();
        v.Require(name.Length <= 200, "name", "Name can be at most 200 characters.");
        byte[]? png = null;
        const string prefix = "data:image/png;base64,";
        if (input.ImageDataUrl is null || !input.ImageDataUrl.StartsWith(prefix, StringComparison.Ordinal))
        {
            v.Add("imageDataUrl", "Sign in the box first.");
        }
        else
        {
            try
            {
                png = Convert.FromBase64String(input.ImageDataUrl[prefix.Length..]);
            }
            catch (FormatException)
            {
                v.Add("imageDataUrl", "The signature image is not valid.");
            }
            if (png is not null && (png.Length > MaxSignatureBytes || png.Length < 8 || png[0] != 0x89 || png[1] != 0x50 || png[2] != 0x4E || png[3] != 0x47))
            {
                v.Add("imageDataUrl", "The signature image is not valid.");
            }
        }
        v.ThrowIfInvalid();

        // One signature per item: signing again replaces it.
        var replaced = input.ItemId is null ? new List<InspectionSignature>() : await _db.Signatures.Where(s => s.InspectionId == id && s.ItemId == input.ItemId).ToListAsync(ct);
        using var stream = new MemoryStream(png!);
        var key = await _files.SaveAsync($"inspections/{id:N}", "signature.png", "image/png", stream, ct);
        _db.Signatures.RemoveRange(replaced);
        _db.Signatures.Add(new InspectionSignature { Id = Guid.NewGuid(), InspectionId = id, ItemId = input.ItemId, UserId = profile.UserId, Name = name, FileKey = key, SignedAt = _clock.UtcNow });
        _audit.Record("Inspection", inspection.Id, "Signed", $"{name} signed {inspection.Number}{Place(input.ItemId, null)}{(replaced.Count > 0 ? ", replacing the previous signature" : "")}.");
        await _db.SaveChangesAsync(ct);
        foreach (var s in replaced)
        {
            await DeleteFileQuietlyAsync(s.FileKey, ct);
        }
        await SyncMediaAnswerAsync(inspection, snapshot, input.ItemId, profile, ct);
        return await _inspections.ToDtoAsync(inspection, profile, ct);
    }

    public async Task<InspectionDto> DeleteSignatureAsync(Guid id, Guid signatureId, CancellationToken ct)
    {
        var (profile, inspection, snapshot) = await EditableAsync(id, ct);
        var signature = await _db.Signatures.FirstOrDefaultAsync(s => s.Id == signatureId && s.InspectionId == id, ct) ?? throw new NotFoundException("The signature was not found.");
        _db.Signatures.Remove(signature);
        _audit.Record("Inspection", inspection.Id, "Signature removed", $"Signature of {signature.Name} removed from {inspection.Number}{Place(signature.ItemId, null)}.");
        await _db.SaveChangesAsync(ct);
        await DeleteFileQuietlyAsync(signature.FileKey, ct);
        await SyncMediaAnswerAsync(inspection, snapshot, signature.ItemId, profile, ct);
        return await _inspections.ToDtoAsync(inspection, profile, ct);
    }

    public async Task<Stream> OpenSignatureAsync(Guid id, Guid signatureId, CancellationToken ct)
    {
        var profile = await _inspections.InternalAsync(ct);
        await _inspections.FindVisibleAsync(id, profile, ct);
        var signature = await _db.Signatures.AsNoTracking().FirstOrDefaultAsync(s => s.Id == signatureId && s.InspectionId == id, ct) ?? throw new NotFoundException("The signature was not found.");
        return await _files.OpenAsync(signature.FileKey, ct);
    }

    /// <summary>Deletes the files of an inspection that is being deleted (rows are removed by the caller).</summary>
    public async Task DeleteFilesAsync(IEnumerable<string> keys, CancellationToken ct)
    {
        foreach (var key in keys)
        {
            await DeleteFileQuietlyAsync(key, ct);
        }
    }

    // ----- Helpers -----

    /// <summary>" (item x)", " (defect)" or nothing, for audit texts.</summary>
    private static string Place(string? itemId, Guid? defectId) =>
        itemId is not null ? $" (item {itemId})" : defectId is not null ? " (defect)" : "";

    private async Task<(AccessProfile Profile, Inspection Inspection, TemplateSnapshot Snapshot)> EditableAsync(Guid id, CancellationToken ct)
    {
        var profile = await _inspections.InternalAsync(ct);
        var inspection = await _inspections.FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(InspectionService.CanEdit(inspection, profile), "This inspection cannot be changed now.");
        return (profile, inspection, InspectionService.Snapshot(inspection));
    }

    /// <summary>Information (photo documentation) and Signature items are answered by having a photo or signature.</summary>
    private async Task SyncMediaAnswerAsync(Inspection inspection, TemplateSnapshot snapshot, string? itemId, AccessProfile profile, CancellationToken ct)
    {
        var item = itemId is null ? null : snapshot.Content.AllItems.FirstOrDefault(i => i.Id == itemId);
        if (item is null || (item.Type != ItemTypes.Info && item.Type != ItemTypes.Signature))
        {
            // Other items keep their answer; a photo can still change what is missing (and the result).
            await _inspections.RecomputeAsync(inspection, ct);
            return;
        }
        var has = item.Type == ItemTypes.Info
            ? await _db.Photos.AnyAsync(p => p.InspectionId == inspection.Id && p.ItemId == item.Id, ct)
            : await _db.Signatures.AnyAsync(s => s.InspectionId == inspection.Id && s.ItemId == item.Id, ct);
        var answer = await _db.Answers.FirstOrDefaultAsync(a => a.InspectionId == inspection.Id && a.ItemId == item.Id, ct);
        if (has)
        {
            if (answer is null)
            {
                answer = new InspectionAnswer { Id = Guid.NewGuid(), InspectionId = inspection.Id, ItemId = item.Id };
                _db.Answers.Add(answer);
            }
            answer.Outcome = AnswerOutcome.Pass;
            answer.AnsweredAt = _clock.UtcNow;
            answer.AnsweredById = profile.UserId;
        }
        else if (answer is not null)
        {
            if (string.IsNullOrWhiteSpace(answer.Comment))
            {
                _db.Answers.Remove(answer);
            }
            else
            {
                answer.Outcome = AnswerOutcome.None;
            }
        }
        await _db.SaveChangesAsync(ct);
        await _inspections.RecomputeAsync(inspection, ct);
    }

    /// <summary>Accepts JPEG, PNG and WebP by their first bytes (the browser's content type is not trusted).</summary>
    internal static async Task<string?> SniffImageAsync(UploadedFile file, Validator v)
    {
        var head = new byte[12];
        var read = 0;
        if (file.Content.CanSeek)
        {
            file.Content.Position = 0;
        }
        while (read < head.Length)
        {
            var n = await file.Content.ReadAsync(head.AsMemory(read));
            if (n == 0)
            {
                break;
            }
            read += n;
        }
        if (file.Content.CanSeek)
        {
            file.Content.Position = 0;
        }
        string? type = null;
        if (read >= 3 && head[0] == 0xFF && head[1] == 0xD8 && head[2] == 0xFF)
        {
            type = "image/jpeg";
        }
        else if (read >= 8 && head[0] == 0x89 && head[1] == 0x50 && head[2] == 0x4E && head[3] == 0x47)
        {
            type = "image/png";
        }
        else if (read >= 12 && head[0] == 'R' && head[1] == 'I' && head[2] == 'F' && head[3] == 'F' && head[8] == 'W' && head[9] == 'E' && head[10] == 'B' && head[11] == 'P')
        {
            type = "image/webp";
        }
        v.Require(type is not null, "file", "Upload a JPEG, PNG or WebP photo.");
        return type;
    }

    private async Task DeleteFileQuietlyAsync(string key, CancellationToken ct)
    {
        try
        {
            await _files.DeleteAsync(key, ct);
        }
        catch (Exception) when (!ct.IsCancellationRequested)
        {
            // The row is gone; a stray file is harmless and is not worth failing the request for.
        }
    }
}
