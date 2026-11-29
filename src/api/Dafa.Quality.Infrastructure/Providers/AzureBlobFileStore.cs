using Azure.Identity;
using Azure.Storage.Blobs;
using Azure.Storage.Blobs.Models;
using Dafa.Quality.Core.Abstractions;
using Microsoft.Extensions.Configuration;

namespace Dafa.Quality.Infrastructure.Providers;

/// <summary>
/// PRODUCTION: files in Azure Blob Storage. Files:AzureBlob:ServiceUri (https://account.blob.core.windows.net)
/// with managed identity (DefaultAzureCredential), or Files:AzureBlob:ConnectionString. Container from
/// Files:AzureBlob:Container (default "quality"). Not exercised on the test site.
/// </summary>
public sealed class AzureBlobFileStore : IFileStore
{
    private readonly BlobContainerClient _container;
    private bool _ensured;

    public AzureBlobFileStore(IConfiguration configuration)
    {
        var section = configuration.GetSection("Files:AzureBlob");
        var containerName = section["Container"];
        if (string.IsNullOrWhiteSpace(containerName))
        {
            containerName = "quality";
        }
        var connectionString = section["ConnectionString"];
        var serviceUri = section["ServiceUri"];
        BlobServiceClient service;
        if (!string.IsNullOrWhiteSpace(connectionString))
        {
            service = new BlobServiceClient(connectionString);
        }
        else if (!string.IsNullOrWhiteSpace(serviceUri))
        {
            service = new BlobServiceClient(new Uri(serviceUri), new DefaultAzureCredential());
        }
        else
        {
            throw new InvalidOperationException("Files:Provider=AzureBlob requires Files:AzureBlob:ServiceUri or Files:AzureBlob:ConnectionString.");
        }
        _container = service.GetBlobContainerClient(containerName);
    }

    public string Name => "AzureBlob";

    private async Task EnsureAsync(CancellationToken cancellationToken)
    {
        if (!_ensured)
        {
            await _container.CreateIfNotExistsAsync(PublicAccessType.None, cancellationToken: cancellationToken);
            _ensured = true;
        }
    }

    public async Task<string> SaveAsync(string folder, string fileName, string contentType, Stream content, CancellationToken cancellationToken)
    {
        await EnsureAsync(cancellationToken);
        var extension = Path.GetExtension(fileName).ToLowerInvariant();
        if (extension.Length > 10 || extension.Any(c => !char.IsLetterOrDigit(c) && c != '.'))
        {
            extension = "";
        }
        var safeFolder = new string(folder.Where(c => char.IsLetterOrDigit(c) || c == '/' || c == '-' || c == '_').ToArray()).Trim('/');
        var key = (safeFolder.Length == 0 ? "misc" : safeFolder) + "/" + Guid.NewGuid().ToString("N") + extension;
        var blob = _container.GetBlobClient(key);
        await blob.UploadAsync(content, new BlobUploadOptions { HttpHeaders = new BlobHttpHeaders { ContentType = contentType } }, cancellationToken);
        return key;
    }

    public async Task<Stream> OpenAsync(string key, CancellationToken cancellationToken)
    {
        var blob = _container.GetBlobClient(key);
        try
        {
            var response = await blob.DownloadStreamingAsync(cancellationToken: cancellationToken);
            return response.Value.Content;
        }
        catch (Azure.RequestFailedException ex) when (ex.Status == 404)
        {
            throw new FileNotFoundException("Stored file is missing.", key);
        }
    }

    public async Task DeleteAsync(string key, CancellationToken cancellationToken)
    {
        await _container.GetBlobClient(key).DeleteIfExistsAsync(cancellationToken: cancellationToken);
    }
}
