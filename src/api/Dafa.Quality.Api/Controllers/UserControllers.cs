using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Users;
using Microsoft.AspNetCore.Mvc;

namespace Dafa.Quality.Api.Controllers;

/// <summary>Settings › Users (admins only; the service checks).</summary>
[Route("api/admin/users")]
public class AdminUsersController : ApiControllerBase
{
    private readonly UserAdminService _service;

    public AdminUsersController(UserAdminService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<List<AdminUserDto>> List(CancellationToken ct) => _service.ListAsync(ct);

    [HttpGet("{id:guid}")]
    public Task<AdminUserDto> Get(Guid id, CancellationToken ct) => _service.GetAsync(id, ct);

    [HttpPost]
    public Task<AdminUserDto> CreateInternal([FromBody] CreateInternalUserInput input, CancellationToken ct) => _service.CreateInternalAsync(input, ct);

    [HttpPost("suppliers")]
    public Task<AdminUserDto> InviteSupplier([FromBody] InviteSupplierUserInput input, CancellationToken ct) => _service.InviteSupplierUserAsync(input, ct);

    [HttpPut("{id:guid}")]
    public Task<AdminUserDto> Update(Guid id, [FromBody] UpdateUserInput input, CancellationToken ct) => _service.UpdateAsync(id, input, ct);

    [HttpPost("{id:guid}/invite")]
    public Task<AdminUserDto> Invite(Guid id, CancellationToken ct) => _service.ResendInvitationAsync(id, ct);

    [HttpPost("{id:guid}/deactivate")]
    public Task<AdminUserDto> Deactivate(Guid id, CancellationToken ct) => _service.SetActiveAsync(id, false, ct);

    [HttpPost("{id:guid}/reactivate")]
    public Task<AdminUserDto> Reactivate(Guid id, CancellationToken ct) => _service.SetActiveAsync(id, true, ct);

    /// <summary>Replaces the name and e-mail of a deactivated user by "Former user N" (cannot be undone).</summary>
    [HttpPost("{id:guid}/anonymise")]
    public Task<AdminUserDto> Anonymise(Guid id, CancellationToken ct) => _service.AnonymiseAsync(id, ct);
}
