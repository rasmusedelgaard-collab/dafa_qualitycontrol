using System.Net;
using System.Net.Http.Json;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Templates;

namespace Dafa.Quality.Tests;

public sealed class TemplateTests : IClassFixture<ApiFactory>
{
    private static readonly Guid FinalType = new("1b000000-0000-4000-8000-000000000003");
    private readonly ApiFactory _factory;

    public TemplateTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static TemplateInput Draft(string name) => new()
    {
        Name = name,
        InspectionTypeIds = { FinalType },
        Sampling = new SamplingSettingsDto { Method = "Aql", AqlLevel = "II", AqlMajor = 2.5m, AqlMinor = 4.0m },
        Content = new TemplateContent
        {
            Sections =
            {
                new TemplateSection
                {
                    Title = new TextDto { En = "Visual" },
                    Items = { new TemplateItem { Type = ItemTypes.PassFail, Text = new TextDto { En = "No cracks", Da = "Ingen revner" } } }
                }
            }
        }
    };

    [Fact]
    public async Task Inspector_sees_published_demo_checklists_and_matching_prefers_product_type()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var list = await client.GetFromJsonAsync<List<TemplateSummaryDto>>("/api/templates");
        Assert.NotEmpty(list!);
        Assert.All(list!, t => Assert.Equal("Published", t.Status));
        var match = await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={FinalType}&productTypeCode=profile");
        Assert.Equal("Final inspection – extruded profiles", match!.First().Name);
        Assert.Contains(match!, t => t.ProductTypeIds.Count == 0);
    }

    [Fact]
    public async Task Draft_publish_new_version_flow()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var created = await (await admin.PostAsJsonAsync("/api/templates", Draft("Gasket final"))).Content.ReadFromJsonAsync<TemplateDto>();
        Assert.Equal("Draft", created!.Status);
        Assert.False(string.IsNullOrEmpty(created.Content.Sections[0].Items[0].Id));

        var published = await (await admin.PostAsync($"/api/templates/{created.Id}/publish", null)).Content.ReadFromJsonAsync<TemplateDto>();
        Assert.Equal("Published", published!.Status);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PutAsJsonAsync($"/api/templates/{created.Id}", Draft("Changed"))).StatusCode);

        var v2 = await (await admin.PostAsync($"/api/templates/{created.Id}/new-version", null)).Content.ReadFromJsonAsync<TemplateDto>();
        Assert.Equal(2, v2!.Version);
        Assert.Equal(created.FamilyId, v2.FamilyId);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync($"/api/templates/{created.Id}/new-version", null)).StatusCode);

        await admin.PostAsync($"/api/templates/{v2.Id}/publish", null);
        var v1 = await admin.GetFromJsonAsync<TemplateDto>($"/api/templates/{created.Id}");
        Assert.Equal("Retired", v1!.Status);
    }

    [Fact]
    public async Task Publishing_needs_items_and_valid_aql()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var empty = Draft("Empty");
        empty.Content.Sections[0].Items.Clear();
        var created = await (await admin.PostAsJsonAsync("/api/templates", empty)).Content.ReadFromJsonAsync<TemplateDto>();
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsync($"/api/templates/{created!.Id}/publish", null)).StatusCode);

        var badAql = Draft("Bad AQL");
        badAql.Sampling.AqlMajor = 3m;
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync("/api/templates", badAql)).StatusCode);
    }

    [Fact]
    public async Task Only_admins_change_checklists()
    {
        var inspector = await _factory.SignInAsync("Jonas Berg");
        Assert.Equal(HttpStatusCode.Forbidden, (await inspector.PostAsJsonAsync("/api/templates", Draft("Nope"))).StatusCode);
    }

    [Fact]
    public async Task Sampling_preview_gives_iso_plan()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var result = await client.GetFromJsonAsync<SamplingResultDto>("/api/templates/sampling?lotSize=1000&method=Aql&aqlLevel=II&aqlMajor=2.5&aqlMinor=4.0");
        Assert.Equal(80, result!.SampleSize);
        var major = result.Plans.Single(p => p.Severity == "Major");
        Assert.Equal((5, 6), (major.Accept, major.Reject));
    }
}
