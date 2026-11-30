using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Audit;
using Dafa.Quality.Core.Capas;
using Dafa.Quality.Core.Dashboards;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.Notifications;
using Dafa.Quality.Core.Orders;
using Dafa.Quality.Core.Reports;
using Dafa.Quality.Core.Retention;
using Dafa.Quality.Core.Services;
using Dafa.Quality.Core.Suppliers;
using Dafa.Quality.Core.Templates;
using Dafa.Quality.Core.Users;
using Microsoft.Extensions.DependencyInjection;

namespace Dafa.Quality.Core;

public static class ServiceCollectionExtensions
{
    /// <summary>Registers the application services. Providers are registered by Infrastructure.</summary>
    public static IServiceCollection AddDafaCore(this IServiceCollection services)
    {
        services.AddSingleton<IClock, SystemClock>();
        services.AddScoped<AuditService>();
        services.AddScoped<NotificationService>();
        services.AddScoped<NotificationSettingsService>();
        services.AddScoped<Settings.GeneralSettingsService>();
        services.AddScoped<MasterData.MasterDataStore>();
        services.AddScoped<MasterData.MasterDataSyncService>();
        services.AddScoped<MasterData.MasterDataService>();
        services.AddScoped<MasterData.ItemService>();
        services.AddScoped<MasterData.CustomerService>();
        services.AddScoped<MasterData.SpecificationService>();
        services.AddScoped<IJob, MasterData.MasterDataSyncJob>();
        services.AddScoped<InspectionNotifier>();
        services.AddScoped<MeService>();
        services.AddScoped<InboxService>();
        services.AddScoped<SystemAdminService>();
        services.AddScoped<LookupService>();
        services.AddScoped<ReferenceAdminService>();
        services.AddScoped<JobRunner>();
        services.AddScoped<IJob, OutboxDispatchJob>();
        services.AddScoped<OrderSyncService>();
        services.AddScoped<OrderService>();
        services.AddScoped<IJob, OrderSyncJob>();
        services.AddScoped<TemplateService>();
        services.AddScoped<Flow.FlowSettingsService>();
        services.AddScoped<Flow.SwitchingService>();
        services.AddScoped<FlowNotifier>();
        services.AddScoped<Documents.DocumentResolver>();
        services.AddScoped<DocumentNotifier>();
        services.AddScoped<Documents.DocumentService>();
        services.AddScoped<IJob, Documents.DocumentReviewJob>();
        services.AddScoped<InspectionService>();
        services.AddScoped<Flow.ConcessionService>();
        services.AddScoped<Flow.NcrService>();
        services.AddScoped<Flow.ApprovalSummaryService>();
        services.AddScoped<InspectionMediaService>();
        services.AddScoped<DefectService>();
        services.AddScoped<InspectionReportService>();
        services.AddScoped<DashboardService>();
        services.AddScoped<CapaNotifier>();
        services.AddScoped<CapaService>();
        services.AddScoped<IJob, CapaReminderJob>();
        services.AddScoped<SupplierNotifier>();
        services.AddScoped<SupplierAccountService>();
        services.AddScoped<UserAdminService>();
        services.AddScoped<SupplierPortalService>();
        services.AddScoped<Search.SearchService>();
        services.AddScoped<AuditLogService>();
        services.AddScoped<RetentionService>();
        services.AddScoped<IJob, RetentionJob>();
        // Release 4, batch H: 8D, customer complaints, supplier self-inspection and the photo gallery.
        services.AddScoped<RecordNotifier>();
        services.AddScoped<EightDService>();
        services.AddScoped<CapaReportService>();
        services.AddScoped<Complaints.ComplaintService>();
        services.AddScoped<SelfInspections.SelfInspectionRelief>();
        services.AddScoped<SelfInspections.SelfInspectionService>();
        services.AddScoped<PhotoGalleryService>();
        // Release 4, batch I: e-mail set-up, the reporting API and AI assistance.
        services.AddScoped<Integration.EmailAdminService>();
        services.AddScoped<Integration.ReportingKeyService>();
        services.AddScoped<Integration.ReportingDataService>();
        services.AddScoped<Integration.AiAssistService>();
        return services;
    }
}
