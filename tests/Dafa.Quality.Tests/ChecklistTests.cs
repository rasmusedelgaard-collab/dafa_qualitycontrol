using System.Net;
using System.Net.Http.Json;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.MasterData;
using Dafa.Quality.Core.Templates;

namespace Dafa.Quality.Tests;

/// <summary>Release 4, batch C: answer types, conditional logic, weighted scoring and specifications (pure rules).</summary>
public sealed class ChecklistRuleTests
{
    private static TextDto T(string en) => new() { En = en };

    private static AnswerFacts A(AnswerOutcome outcome, decimal? number = null, params string[] choices) => new(outcome, number, choices, false);

    private static TemplateContent Content() => new()
    {
        Scoring = new TemplateScoring { Rule = ResultRules.Both, PassPercent = 80 },
        Sections =
        {
            new TemplateSection
            {
                Id = "a", Title = T("A"), Weight = 1,
                Items =
                {
                    new TemplateItem
                    {
                        Id = "ok", Type = ItemTypes.YesNo, Text = T("Complete?"),
                        Choices = { new TemplateChoice { Id = "yes", Text = T("Yes") }, new TemplateChoice { Id = "no", Text = T("No"), IsFail = true } },
                        Rules = { new ItemRule { Id = "r1", When = RuleConditions.Choice, ChoiceIds = { "no" }, ShowItemIds = { "why" }, RequirePhoto = true } }
                    },
                    new TemplateItem { Id = "why", Type = ItemTypes.Text, Text = T("Why?"), Points = 0 },
                    new TemplateItem
                    {
                        Id = "skip", Type = ItemTypes.PassFail, Text = T("Collected by the customer?"), Points = 0,
                        Rules = { new ItemRule { Id = "r2", When = RuleConditions.Pass, SkipSectionIds = { "c" } } }
                    }
                }
            },
            new TemplateSection
            {
                Id = "b", Title = T("B"), Weight = 3,
                Items =
                {
                    new TemplateItem
                    {
                        Id = "stars", Type = ItemTypes.Rating, Text = T("Look"), ScaleMin = 1, ScaleMax = 5, PassThreshold = 3, Points = 2,
                        Rules = { new ItemRule { Id = "r3", When = RuleConditions.Below, Value = 3, RequireComment = true } }
                    },
                    new TemplateItem { Id = "slide", Type = ItemTypes.Slider, Text = T("Clean"), ScaleMin = 0, ScaleMax = 10, Step = 1, PassThreshold = 6 }
                }
            },
            new TemplateSection
            {
                Id = "c", Title = T("C"), Weight = 1,
                Items = { new TemplateItem { Id = "truck", Type = ItemTypes.PassFail, Text = T("Truck clean") } }
            }
        }
    };

    [Fact]
    public void New_types_map_to_pass_and_fail()
    {
        var rating = new TemplateItem { Type = ItemTypes.Rating, ScaleMax = 5, PassThreshold = 3 };
        Assert.Equal(AnswerOutcome.Fail, InspectionRules.Evaluate(rating, AnswerOutcome.None, 2, null, Array.Empty<string>(), false, false));
        Assert.Equal(AnswerOutcome.Pass, InspectionRules.Evaluate(rating, AnswerOutcome.None, 3, null, Array.Empty<string>(), false, false));
        Assert.Equal(AnswerOutcome.Pass, InspectionRules.Evaluate(new TemplateItem { Type = ItemTypes.Scale }, AnswerOutcome.None, 1, null, Array.Empty<string>(), false, false));
        var counter = new TemplateItem { Type = ItemTypes.Counter, Min = 1, Max = 40 };
        Assert.Equal(AnswerOutcome.Fail, InspectionRules.Evaluate(counter, AnswerOutcome.None, 0, null, Array.Empty<string>(), false, false));
        Assert.Equal(AnswerOutcome.Pass, InspectionRules.Evaluate(new TemplateItem { Type = ItemTypes.Date }, AnswerOutcome.None, null, "2026-11-30", Array.Empty<string>(), false, false));
        Assert.Equal(AnswerOutcome.None, InspectionRules.Evaluate(new TemplateItem { Type = ItemTypes.Time }, AnswerOutcome.None, null, " ", Array.Empty<string>(), false, false));
        var yesNo = new TemplateItem { Type = ItemTypes.YesNo, Choices = TemplateService.YesNoChoices(Array.Empty<TemplateChoice>()) };
        Assert.Equal(AnswerOutcome.Fail, InspectionRules.Evaluate(yesNo, AnswerOutcome.None, null, null, new[] { "no" }, false, false));
        Assert.Equal(AnswerOutcome.Pass, InspectionRules.Evaluate(yesNo, AnswerOutcome.None, null, null, new[] { "yes" }, false, false));
        Assert.Equal(AnswerOutcome.NotApplicable, InspectionRules.Evaluate(yesNo, AnswerOutcome.NotApplicable, null, null, Array.Empty<string>(), false, false));
    }

    [Fact]
    public void Follow_up_items_are_hidden_until_their_rule_applies_and_hidden_items_are_not_required()
    {
        var content = Content();
        var snapshot = new TemplateSnapshot { Content = content };
        var none = new Dictionary<string, AnswerFacts>();
        var state = InspectionRules.State(content, none);
        Assert.Contains("why", state.HiddenItems);
        Assert.DoesNotContain("truck", state.HiddenItems);

        var answers = new Dictionary<string, AnswerFacts> { ["ok"] = A(AnswerOutcome.Fail, null, "no") };
        state = InspectionRules.State(content, answers);
        Assert.DoesNotContain("why", state.HiddenItems);
        Assert.Contains("ok", state.PhotoRequired);
        var missing = InspectionRules.Missing(snapshot, state, answers, new HashSet<string>());
        Assert.Contains(missing, m => m.Contains("Add a photo to \"Complete?\""));

        // A pass on "skip" skips section C: its item is hidden and no longer required.
        answers["skip"] = A(AnswerOutcome.Pass);
        state = InspectionRules.State(content, answers);
        Assert.Contains("c", state.HiddenSections);
        Assert.Contains("truck", state.HiddenItems);
        answers["why"] = new AnswerFacts(AnswerOutcome.Pass, null, Array.Empty<string>(), false);
        answers["stars"] = A(AnswerOutcome.Pass, 4);
        answers["slide"] = A(AnswerOutcome.Pass, 8);
        missing = InspectionRules.Missing(snapshot, state, answers, new HashSet<string> { "ok" });
        Assert.Empty(missing);

        // A low rating asks for a comment.
        answers["stars"] = A(AnswerOutcome.Fail, 2);
        state = InspectionRules.State(content, answers);
        Assert.Contains("stars", state.CommentRequired);
        Assert.Contains(InspectionRules.Missing(snapshot, state, answers, new HashSet<string> { "ok" }), m => m.StartsWith("Add a comment"));
    }

    [Fact]
    public void Hidden_items_are_not_counted_in_results()
    {
        var content = Content();
        var snapshot = new TemplateSnapshot { Content = content, Sampling = new SamplingSettingsDto { Method = "None" } };
        var plan = new SamplingResultDto { Method = "None" };
        // The truck failed, but the section was skipped: no major nonconformity.
        var answers = new Dictionary<string, AnswerFacts>
        {
            ["ok"] = A(AnswerOutcome.Pass, null, "yes"),
            ["skip"] = A(AnswerOutcome.Pass),
            ["truck"] = A(AnswerOutcome.Fail),
            ["stars"] = A(AnswerOutcome.Pass, 5),
            ["slide"] = A(AnswerOutcome.Pass, 10)
        };
        var assessment = InspectionRules.Assess(snapshot, plan, answers, Array.Empty<Defect>());
        Assert.Equal(0, assessment.Counts.Single(c => c.Severity == "Major").Found);
        Assert.Equal(InspectionResult.Pass, assessment.Result);
        Assert.Equal(100m, assessment.Score!.Percent);
    }

    [Fact]
    public void Score_weights_sections_and_grades_scales()
    {
        var content = Content();
        var answers = new Dictionary<string, AnswerFacts>
        {
            ["ok"] = A(AnswerOutcome.Fail, null, "no"),   // section A: 0 of 1 point
            ["stars"] = A(AnswerOutcome.Pass, 4),        // (4-1)/(5-1) = 0.75 of 2 points
            ["slide"] = A(AnswerOutcome.Fail, 5),        // 0.5 of 1 point
            ["truck"] = A(AnswerOutcome.NotApplicable)   // left out
        };
        var state = InspectionRules.State(content, answers);
        var score = InspectionRules.Score(content, state, answers)!;
        var b = score.Sections.Single(s => s.SectionId == "b");
        Assert.Equal(2m, b.Earned);
        Assert.Equal(3m, b.Possible);
        Assert.Equal(66.7m, b.Percent);
        Assert.Equal(0m, score.Sections.Single(s => s.SectionId == "a").Percent);
        Assert.DoesNotContain(score.Sections, s => s.SectionId == "c");
        // (0 x 1 + 66.67 x 3) / 4 = 50.0
        Assert.Equal(50.0m, score.Percent);
        Assert.False(score.Passed);
    }

    [Fact]
    public void Result_rule_decides_between_defects_and_score()
    {
        var plan = new SamplingResultDto { Method = "None" };
        var clean = new List<SeverityCountDto>
        {
            new() { Severity = "Critical" }, new() { Severity = "Major" }, new() { Severity = "Minor", Found = 1 }
        };
        var low = new ScoreDto { Percent = 70, PassPercent = 80, Passed = false };
        var high = new ScoreDto { Percent = 90, PassPercent = 80, Passed = true };
        Assert.Equal(InspectionResult.ConditionalPass, InspectionRules.Result(plan, clean, new TemplateScoring(), low));
        Assert.Equal(InspectionResult.Fail, InspectionRules.Result(plan, clean, new TemplateScoring { Rule = ResultRules.Score }, low));
        Assert.Equal(InspectionResult.Pass, InspectionRules.Result(plan, clean, new TemplateScoring { Rule = ResultRules.Score }, high));
        Assert.Equal(InspectionResult.Fail, InspectionRules.Result(plan, clean, new TemplateScoring { Rule = ResultRules.Both }, low));
        Assert.Equal(InspectionResult.ConditionalPass, InspectionRules.Result(plan, clean, new TemplateScoring { Rule = ResultRules.Both }, high));
        Assert.Equal(InspectionResult.Pass, InspectionRules.Result(plan, clean, new TemplateScoring { Rule = ResultRules.Score }, null));
    }

    [Fact]
    public void Legacy_photo_items_become_documentation_items_that_need_a_photo()
    {
        const string json = "{\"sections\":[{\"id\":\"s\",\"title\":{\"en\":\"S\"},\"items\":[{\"id\":\"p\",\"type\":\"Photo\",\"text\":{\"en\":\"Photo of the goods\"},\"required\":true}]}]}";
        var content = TemplateContent.Parse(json);
        var item = content.AllItems.Single();
        Assert.Equal(ItemTypes.Info, item.Type);
        Assert.True(item.PhotoRequired);
        Assert.False(item.Required);
        Assert.Equal(ResultRules.Defects, content.Scoring.Rule);
        var state = InspectionRules.State(content, new Dictionary<string, AnswerFacts>());
        Assert.Contains("p", state.PhotoRequired);
    }

    [Fact]
    public void Specification_limits_are_copied_and_critical_to_quality_raises_the_severity()
    {
        var content = new TemplateContent
        {
            Sections =
            {
                new TemplateSection
                {
                    Id = "d", Title = T("D"),
                    Items =
                    {
                        new TemplateItem { Id = "w", Type = ItemTypes.Measurement, SpecKey = "wall", Min = 1, Max = 3, Unit = "mm", Text = T("Wall") },
                        new TemplateItem { Id = "x", Type = ItemTypes.Measurement, SpecKey = "NOPE", Min = 5, Max = 6, Text = T("Other") }
                    }
                }
            }
        };
        var type = new ProductType
        {
            Id = Guid.NewGuid(), Code = "PROFILE", SpecRevision = 4,
            SpecificationsJson = "[{\"key\":\"WALL\",\"name\":\"Wall thickness\",\"nominal\":2,\"lower\":1.85,\"upper\":2.15,\"unit\":\"mm\",\"criticalToQuality\":true,\"drawingRef\":\"DWG-1\"}]"
        };
        var spec = SpecificationService.Apply(content, type, DateTime.UtcNow)!;
        Assert.Equal(4, spec.Revision);
        var wall = content.AllItems.Single(i => i.Id == "w");
        Assert.Equal((1.85m, 2.15m, 2m), (wall.Min!.Value, wall.Max!.Value, wall.Nominal!.Value));
        Assert.Equal("Critical", wall.Severity);
        Assert.Equal("Wall thickness", wall.Spec!.Characteristic);
        var other = content.AllItems.Single(i => i.Id == "x");
        Assert.Equal((5m, 6m), (other.Min!.Value, other.Max!.Value));
        Assert.Null(other.Spec);
        Assert.Null(SpecificationService.Apply(content, null, DateTime.UtcNow));
    }
}

/// <summary>Release 4, batch C through the API: the demo checklist "Outgoing delivery".</summary>
public sealed class ChecklistApiTests : IClassFixture<ApiFactory>
{
    private static readonly Guid OutgoingType = new("1b000000-0000-4000-8000-000000000004");
    private readonly ApiFactory _factory;

    public ChecklistApiTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<T> OkAsync<T>(Task<HttpResponseMessage> call)
    {
        var response = await call;
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    /// <summary>An outgoing inspection of a typed-in order for an item of the item master.</summary>
    private static async Task<InspectionDto> StartAsync(HttpClient client, string itemNo = "10-2041")
    {
        var lookups = (await client.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        var dk = lookups.Sites.Single(s => s.Code == "DK").Id;
        var template = (await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={OutgoingType}"))!.First();
        return await OkAsync<InspectionDto>(client.PostAsJsonAsync("/api/inspections", new CreateInspectionInput
        {
            InspectionTypeId = OutgoingType, TemplateId = template.Id, SiteId = dk, OrderNo = "TEST-" + Guid.NewGuid().ToString("N")[..6], ItemNo = itemNo, ItemName = "Test item", LotSize = 100
        }));
    }

    private static Task<InspectionDto> AnswerAsync(HttpClient client, InspectionDto i, string itemId, AnswerInput input) =>
        OkAsync<InspectionDto>(client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/{itemId}", input));

    [Fact]
    public async Task Bound_measurements_take_the_product_types_specification_found_through_the_item_master()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var i = await StartAsync(jonas);
        Assert.NotNull(i.ProductTypeId);
        Assert.Equal("PROFILE", i.Specification!.ProductTypeCode);
        Assert.Equal(1, i.Specification.Revision);
        var wall = i.Content.AllItems.Single(x => x.Id == "wall");
        Assert.Equal((1.85m, 2.15m), (wall.Min!.Value, wall.Max!.Value));
        Assert.True(wall.Spec!.CriticalToQuality);
        Assert.Equal("Critical", wall.Severity);

        // 1.82 is inside the checklist's own limits (1.8–2.2) but outside the specification.
        i = await AnswerAsync(jonas, i, "wall", new AnswerInput { NumberValue = 1.82m });
        Assert.Equal("Fail", i.Answers.Single(a => a.ItemId == "wall").Outcome);
        Assert.Equal(1, i.Counts.Single(c => c.Severity == "Critical").Found);
        Assert.Equal("Fail", i.ComputedResult);
    }

    [Fact]
    public async Task A_rule_shows_a_follow_up_requires_a_photo_and_notifies_the_site_qc_manager_once()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var i = await StartAsync(jonas);
        Assert.Contains("missing", i.HiddenItemIds);

        i = await AnswerAsync(jonas, i, "complete", new AnswerInput { Choices = new List<string> { "no" } });
        Assert.Equal("Fail", i.Answers.Single(a => a.ItemId == "complete").Outcome);
        Assert.DoesNotContain("missing", i.HiddenItemIds);
        Assert.Contains("complete", i.PhotoRequiredItemIds);
        // The overview photo of the documentation section is always required, so two items need a photo now.
        Assert.Contains("overview", i.PhotoRequiredItemIds);
        Assert.Contains("Add photos to 2 items.", i.Missing);

        // Back and forth: one notification.
        i = await AnswerAsync(jonas, i, "complete", new AnswerInput { Choices = new List<string> { "yes" } });
        Assert.Contains("missing", i.HiddenItemIds);
        i = await AnswerAsync(jonas, i, "complete", new AnswerInput { Choices = new List<string> { "no" } });
        var mette = await _factory.SignInAsync("Mette Holm");
        var alerts = (await mette.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!.Items.Where(n => n.Kind == "ChecklistAlert" && n.Link.EndsWith(i.Id.ToString())).ToList();
        var alert = Assert.Single(alerts);
        Assert.Contains("Nej", alert.Text); // Mette reads Danish: the answer in her language
        var own = (await jonas.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!.Items;
        Assert.DoesNotContain(own, n => n.Kind == "ChecklistAlert");
    }

    [Fact]
    public async Task Skipped_section_is_not_required_and_the_score_reaches_register_and_csv()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var i = await StartAsync(jonas);
        Assert.Equal(400, (int)(await jonas.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/overall", new AnswerInput { NumberValue = 6 })).StatusCode);
        Assert.Equal(400, (int)(await jonas.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/clean", new AnswerInput { NumberValue = 2.5m })).StatusCode);
        Assert.Equal(400, (int)(await jonas.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/proddate", new AnswerInput { TextValue = "30.11.2026" })).StatusCode);

        i = await AnswerAsync(jonas, i, "complete", new AnswerInput { Choices = new List<string> { "yes" } });
        i = await AnswerAsync(jonas, i, "pallets", new AnswerInput { NumberValue = 6 });
        i = await AnswerAsync(jonas, i, "proddate", new AnswerInput { TextValue = "2026-11-28" });
        i = await AnswerAsync(jonas, i, "pickup", new AnswerInput { Choices = new List<string> { "yes" } });
        Assert.Contains("transport", i.HiddenSectionIds);
        Assert.Contains("truck", i.HiddenItemIds);
        i = await AnswerAsync(jonas, i, "overall", new AnswerInput { NumberValue = 5 });
        i = await AnswerAsync(jonas, i, "clean", new AnswerInput { NumberValue = 10 });
        i = await AnswerAsync(jonas, i, "labels", new AnswerInput { NumberValue = 10 });
        i = await AnswerAsync(jonas, i, "width", new AnswerInput { NumberValue = 12 });
        i = await AnswerAsync(jonas, i, "wall", new AnswerInput { NumberValue = 2 });
        Assert.Equal(100m, i.Score!.Percent);
        Assert.Equal("Pass", i.ComputedResult);
        // Only the overview photo is missing now; the skipped truck question is not.
        Assert.Equal("Add a photo to \"Overview photo of the loaded goods\".", Assert.Single(i.Missing));

        var list = await OkAsync<Paged<InspectionSummaryDto>>(jonas.GetAsync("/api/inspections?mine=true&pageSize=500"));
        Assert.Equal(100m, list.Items.Single(x => x.Id == i.Id).Score);
        var csv = await jonas.GetStringAsync("/api/inspections/export?mine=true");
        Assert.Contains("Score (%)", csv);
        Assert.Contains(";100.0;", csv);
    }

    [Fact]
    public async Task Specification_changes_raise_the_revision_and_do_not_change_started_inspections()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var type = await OkAsync<ProductTypeDto>(admin.PostAsJsonAsync("/api/admin/reference/product-types", new ProductTypeInput { Code = "SPECTEST", Name = new TextDto { En = "Spec test" }, IsActive = true }));
        await OkAsync<ItemDto>(admin.PostAsJsonAsync("/api/admin/items", new ItemInput { Number = "SPEC-1", Name = "Spec test item", ProductTypeCode = "SPECTEST", Unit = "pcs" }));
        var input = new ProductSpecificationsInput
        {
            Revision = 0,
            Characteristics = { new SpecCharacteristicDto { Key = "wall", Name = "Wall", Lower = 1, Upper = 2, Unit = "mm" } }
        };
        var saved = await OkAsync<ProductSpecificationsDto>(admin.PutAsJsonAsync($"/api/product-types/{type.Id}/specifications", input));
        Assert.Equal(1, saved.Revision);
        Assert.Equal("WALL", saved.Characteristics.Single().Key);

        // A stale revision is refused; bad limits are refused; inspectors cannot change specifications.
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PutAsJsonAsync($"/api/product-types/{type.Id}/specifications", input)).StatusCode);
        var bad = new ProductSpecificationsInput { Revision = 1, Characteristics = { new SpecCharacteristicDto { Key = "W", Name = "W", Lower = 3, Upper = 2 } } };
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync($"/api/product-types/{type.Id}/specifications", bad)).StatusCode);
        var jonas = await _factory.SignInAsync("Jonas Berg");
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.PutAsJsonAsync($"/api/product-types/{type.Id}/specifications", new ProductSpecificationsInput { Revision = 1 })).StatusCode);

        var first = await StartAsync(jonas, "SPEC-1");
        Assert.Equal((1m, 2m), (first.Content.AllItems.Single(x => x.Id == "wall").Min!.Value, first.Content.AllItems.Single(x => x.Id == "wall").Max!.Value));

        input.Revision = 1;
        input.Characteristics[0].Upper = 5;
        saved = await OkAsync<ProductSpecificationsDto>(admin.PutAsJsonAsync($"/api/product-types/{type.Id}/specifications", input));
        Assert.Equal(2, saved.Revision);

        first = await OkAsync<InspectionDto>(jonas.GetAsync($"/api/inspections/{first.Id}"));
        Assert.Equal(2m, first.Content.AllItems.Single(x => x.Id == "wall").Max);
        Assert.Equal(1, first.Specification!.Revision);
        var second = await StartAsync(jonas, "SPEC-1");
        Assert.Equal(5m, second.Content.AllItems.Single(x => x.Id == "wall").Max);
        Assert.Equal(2, second.Specification!.Revision);

        var keys = await OkAsync<List<SpecKeyDto>>(admin.GetAsync("/api/product-types/specification-keys"));
        Assert.Contains(keys, k => k.Key == "WALL" && k.ProductTypeCodes.Contains("SPECTEST") && k.ProductTypeCodes.Contains("PROFILE"));
    }

    [Fact]
    public async Task Checklists_refuse_photo_items_backward_rules_and_odd_scales()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        TemplateInput Draft(params TemplateItem[] items) => new()
        {
            Name = "Rules check",
            InspectionTypeIds = { OutgoingType },
            Sampling = new SamplingSettingsDto { Method = "None" },
            Content = new TemplateContent { Sections = { new TemplateSection { Id = "s", Title = new TextDto { En = "S" }, Items = items.ToList() } } }
        };
        var photo = await admin.PostAsJsonAsync("/api/templates", Draft(new TemplateItem { Id = "p", Type = ItemTypes.Photo, Text = new TextDto { En = "Photo" } }));
        Assert.Equal(HttpStatusCode.BadRequest, photo.StatusCode);
        Assert.Contains("no longer an answer type", await photo.Content.ReadAsStringAsync());

        var backward = Draft(
            new TemplateItem { Id = "a", Type = ItemTypes.Text, Text = new TextDto { En = "A" } },
            new TemplateItem { Id = "b", Type = ItemTypes.PassFail, Text = new TextDto { En = "B" }, Rules = { new ItemRule { When = RuleConditions.Fail, ShowItemIds = { "a" } } } });
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync("/api/templates", backward)).StatusCode);

        var stars = Draft(new TemplateItem { Id = "r", Type = ItemTypes.Rating, ScaleMax = 12, Text = new TextDto { En = "R" } });
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync("/api/templates", stars)).StatusCode);

        var good = Draft(
            new TemplateItem { Id = "q", Type = ItemTypes.YesNo, Text = new TextDto { En = "Q" }, Rules = { new ItemRule { When = RuleConditions.Choice, ChoiceIds = { "no" }, ShowItemIds = { "f" }, NotifyRoles = { "QcManager" } } } },
            new TemplateItem { Id = "f", Type = ItemTypes.Counter, Text = new TextDto { En = "F" } });
        good.Content.Scoring = new TemplateScoring { Rule = ResultRules.Score, PassPercent = 75 };
        var created = await OkAsync<TemplateDto>(admin.PostAsJsonAsync("/api/templates", good));
        var q = created.Content.AllItems.First();
        Assert.Equal(new[] { "yes", "no" }, q.Choices.Select(c => c.Id));
        Assert.True(q.Choices.Single(c => c.Id == "no").IsFail);
        Assert.Equal("f", q.Rules.Single().ShowItemIds.Single());
        Assert.Equal(75m, created.Content.Scoring.PassPercent);
        await OkAsync<TemplateDto>(admin.PostAsync($"/api/templates/{created.Id}/publish", null));
    }
}
