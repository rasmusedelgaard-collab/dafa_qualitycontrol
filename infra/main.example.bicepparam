// Example parameters for infra/main.bicep (DAFA Quality production).
// Copy to main.bicepparam (git-ignored) and replace the placeholders. This file holds NO secrets:
// client secrets and ERP connection strings go into Key Vault and are only referenced here by name.
// All ids below are placeholders (all zeros) - never commit real tenant, subscription or object ids.
using './main.bicep'

param location = 'westeurope'
param workloadName = 'dafaquality'
param environmentName = 'prod'

// Public address once the custom domain is bound (RUNBOOK step 9). Empty until then.
param publicHostName = ''

// Small defaults; see the cost notes in docs/RUNBOOK.md.
param appServicePlanSku = 'P0v3'
param appServicePlanCapacity = 1
param enableStagingSlot = true
param sqlDatabaseSkuName = 'S1'
param sqlDatabaseSkuTier = 'Standard'
param storageSku = 'Standard_GRS'

// Entra group that administers the SQL server (create it first; RUNBOOK step 1).
param sqlAdminGroupName = 'sg-dafa-quality-sql-admins'
param sqlAdminGroupObjectId = '00000000-0000-0000-0000-000000000000'

// Entra group of the IT partner / admins who may set Key Vault secrets.
param keyVaultAdminGroupObjectId = '00000000-0000-0000-0000-000000000000'

// Internal sign-in (RUNBOOK step 5). The tenant id defaults to the deployment's tenant.
param entraClientId = '00000000-0000-0000-0000-000000000000'
param bootstrapAdmins = [
  'first.admin@example.com'
]
param entraRoleMappings = [
  {
    group: '00000000-0000-0000-0000-000000000001' // e.g. sg-qc-dk-managers
    roles: 'QcManager,Inspector'
    sites: 'DK'
  }
  {
    group: '00000000-0000-0000-0000-000000000002' // e.g. sg-qc-pl-inspectors
    roles: 'Inspector'
    sites: 'PL'
  }
  {
    group: '00000000-0000-0000-0000-000000000003' // e.g. sg-group-management
    roles: 'Management'
    sites: '*'
  }
  {
    appRole: 'Quality.Admin'
    roles: 'Admin'
    sites: '*'
  }
]

// Supplier sign-in with Entra External ID (RUNBOOK step 6). Leave empty to keep it off.
param externalIdAuthority = ''
param externalIdClientId = ''

// E-mail (RUNBOOK step 7).
param emailProvider = 'Graph'
param emailSender = 'quality-noreply@example.com'

param databaseSchemaMode = 'Migrate'
param ordersProvider = 'Sql'

// App setting -> Key Vault secret name. Add a line only after the secret exists in Key Vault.
param keyVaultReferences = {
  AzureAd__ClientSecret: 'AzureAd--ClientSecret'
  // ExternalId__ClientSecret: 'ExternalId--ClientSecret'
  // Orders__Sources__DK__ConnectionString: 'Orders--Sources--DK--ConnectionString'
  // Orders__Sources__PL__ConnectionString: 'Orders--Sources--PL--ConnectionString'
  // Orders__Sources__IT__ConnectionString: 'Orders--Sources--IT--ConnectionString'
  // Orders__Sources__CN__ConnectionString: 'Orders--Sources--CN--ConnectionString'
  // Email__Smtp__Password: 'Email--Smtp--Password'
}

// Plain settings (no secrets), see the configuration reference in docs/RUNBOOK.md.
param extraAppSettings = {
  // Orders__Sources__DK__ProductionQuery: 'SELECT ... FROM dbo.vw_QcProductionOrders'
  // Orders__Sources__DK__PurchaseQuery: 'SELECT ... FROM dbo.vw_QcPurchaseOrders'
}

param alertEmails = [
  'it-alerts@example.com'
]

// Backups (owner decision, RUNBOOK "Decisions before go-live").
param sqlPointInTimeRestoreDays = 35
param sqlLtrWeekly = 'P5W'
param sqlLtrMonthly = 'P12M'
param sqlLtrYearly = 'P10Y'
