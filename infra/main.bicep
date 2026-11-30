// DAFA Quality - Azure production environment.
//
// STATUS: NOT DEPLOYED YET. Compiled and linted in CI (job "infra"); it has not been run against a
// subscription. docs/RUNBOOK.md is the step-by-step guide; read it before the first deployment.
//
// Scope: one resource group.
//   az deployment group create -g <resource-group> -f infra/main.bicep -p infra/main.bicepparam
//
// What it creates
//   - App Service plan (Linux) + Web App (.NET 10, system-assigned managed identity, HTTPS only,
//     TLS 1.2, health check /healthz), optional "staging" slot for zero-downtime swaps
//   - Azure SQL logical server (Microsoft Entra-only authentication) + ONE application database for
//     all four sites (DK, PL, IT, CN are rows in it, not separate databases), point-in-time restore
//     and long-term retention backups, auditing to Log Analytics
//   - Storage account (private containers "quality" for photos and signatures and "dataprotection"
//     for the sign-in cookie keys; no public access, no account keys, soft delete, versioning)
//   - Key Vault (RBAC) for the few remaining secrets + a key that wraps the cookie keys
//   - Log Analytics + Application Insights, availability test, alerts and an action group
//   - Role assignments for the Web App identity (and the slot's): blob data, Key Vault secrets and key
//
// What it does NOT do (manual steps in docs/RUNBOOK.md): create the SQL database user for the app
// identity (T-SQL), Entra app registrations, External ID tenant, Key Vault secret values, Graph
// mail permission, custom domain and certificate, GitHub OIDC federation.
//
// Every app setting is owned by this template: a redeploy replaces settings added by hand in the
// portal. Put extra settings in `extraAppSettings` and secrets in `keyVaultReferences`.

targetScope = 'resourceGroup'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

@description('Maps an Entra group (object id) or an app role value to app roles and sites.')
type roleMapping = {
  @description('Object id of the Entra security group (as sent in the groups claim). Give group or appRole.')
  group: string?
  @description('App role value of the app registration (roles claim). Give group or appRole.')
  appRole: string?
  @description('Comma-separated roles: Inspector, ProductionUser, QcManager, Management, Admin.')
  roles: string
  @description('Comma-separated site codes (DK, PL, IT, CN) or * for all sites.')
  sites: string
}

// ---------------------------------------------------------------------------
// General
// ---------------------------------------------------------------------------

@description('Azure region for every resource. Keep DAFA data in the EU.')
param location string = 'westeurope'

@description('Short workload name used in resource names (lowercase letters and digits).')
@minLength(3)
@maxLength(12)
param workloadName string = 'dafaquality'

@description('Environment name used in resource names.')
@allowed([
  'prod'
  'staging'
  'test'
])
param environmentName string = 'prod'

@description('Tags applied to every resource (cost reporting).')
param tags object = {
  application: 'dafa-quality'
  environment: environmentName
  owner: 'DAFA Quality'
  managedBy: 'bicep'
}

// ---------------------------------------------------------------------------
// App Service
// ---------------------------------------------------------------------------

@description('App Service plan SKU (Linux). P0v3 is the smallest with deployment slots and is the default. B1 is cheaper but has no slots (set enableStagingSlot=false). Cost-relevant.')
param appServicePlanSku string = 'P0v3'

@description('Number of instances. 1 is enough for DAFA\'s user count; 2+ adds resilience and cost.')
@minValue(1)
@maxValue(10)
param appServicePlanCapacity int = 1

@description('Create a "staging" deployment slot (needs Standard, Premium v3 or higher). The deploy workflow deploys there, checks health and swaps.')
param enableStagingSlot bool = true

@description('Public host name users open, e.g. quality.dafa-group.com. Empty = the default *.azurewebsites.net name. The custom domain itself is bound by hand (docs/RUNBOOK.md).')
param publicHostName string = ''

// ---------------------------------------------------------------------------
// Sign-in (Microsoft Entra ID for DAFA staff, Entra External ID for suppliers)
// ---------------------------------------------------------------------------

@description('Microsoft Entra tenant id of DAFA (internal users).')
param entraTenantId string = tenant().tenantId

@description('Application (client) id of the internal app registration. Empty until it exists.')
param entraClientId string = ''

@description('External ID authority for supplier sign-in, e.g. https://<tenant>.ciamlogin.com/<tenant id>/v2.0. Empty = supplier sign-in off.')
param externalIdAuthority string = ''

@description('Application (client) id of the app registration in the External ID tenant. Empty = supplier sign-in off.')
param externalIdClientId string = ''

@description('E-mail addresses / UPNs that always get the Admin role (first administrators).')
param bootstrapAdmins string[] = []

@description('Entra group / app role to role and site mapping, applied at every sign-in.')
param entraRoleMappings roleMapping[] = []

// ---------------------------------------------------------------------------
// Application behaviour
// ---------------------------------------------------------------------------

@description('Database schema handling. Migrate = EF Core migrations (production; the build must contain them, see RUNBOOK "Database schema"). EnsureCreated = create tables in an empty database only (trial; never upgrades or drops).')
@allowed([
  'Migrate'
  'EnsureCreated'
])
param databaseSchemaMode string = 'Migrate'

@description('E-mail transport. Graph = Microsoft Graph sendMail, with the managed identity (no secret) or with an Entra app registration when Email__Graph__TenantId and Email__Graph__ClientId (extraAppSettings) and Email__Graph__ClientSecret (keyVaultReferences) are set (docs/RUNBOOK.md step 7). Smtp = SMTP server (password in Key Vault). Outbox = do not send (test mode).')
@allowed([
  'Graph'
  'Smtp'
  'Outbox'
])
param emailProvider string = 'Graph'

@description('Mailbox the e-mails are sent from (Graph), e.g. quality-noreply@dafa-group.com.')
param emailSender string = ''

@description('Order source: Sql = each site\'s ERP database (connections in keyVaultReferences, queries in extraAppSettings); Demo = generated orders (trial only).')
@allowed([
  'Sql'
  'Demo'
])
param ordersProvider string = 'Sql'

@description('App setting name -> Key Vault secret name. The secret must exist before the app needs it (an unresolved reference reaches the app as the literal text). Names use "__" for ":" in settings and "--" in secret names.')
param keyVaultReferences object = {
  AzureAd__ClientSecret: 'AzureAd--ClientSecret'
}

@description('Further plain (non-secret) app settings, e.g. order queries per site or SMTP host. They win over the defaults of this template.')
param extraAppSettings object = {}

// ---------------------------------------------------------------------------
// Azure SQL
// ---------------------------------------------------------------------------

@description('Display name of the Microsoft Entra group that administers the SQL server (create it first).')
param sqlAdminGroupName string

@description('Object id of that Entra group.')
param sqlAdminGroupObjectId string

@description('Database SKU name. S1 (Standard, 20 DTU) is a small sensible start; S0 is cheaper, S2 / GP_S_Gen5_1 if dashboards get slow. Cost-relevant.')
param sqlDatabaseSkuName string = 'S1'

@description('Database SKU tier matching the SKU name (Basic, Standard, Premium, GeneralPurpose).')
param sqlDatabaseSkuTier string = 'Standard'

@description('Maximum database size in GB (the data is text; photos are in Blob Storage).')
param sqlDatabaseMaxSizeGb int = 50

@description('Backup storage redundancy. Geo keeps a copy in the paired EU region. Cost-relevant.')
@allowed([
  'Geo'
  'Zone'
  'Local'
])
param sqlBackupRedundancy string = 'Geo'

@description('Point-in-time restore window in days (Basic tier: at most 7).')
@minValue(1)
@maxValue(35)
param sqlPointInTimeRestoreDays int = 35

@description('Long-term retention: weekly full backups kept for (ISO 8601, PT0S = none).')
param sqlLtrWeekly string = 'P5W'

@description('Long-term retention: monthly backups kept for.')
param sqlLtrMonthly string = 'P12M'

@description('Long-term retention: yearly backups kept for. P10Y matches the 10-year record retention (owner decision, see RUNBOOK).')
param sqlLtrYearly string = 'P10Y'

@description('Week of the year whose backup is kept as the yearly backup.')
@minValue(1)
@maxValue(52)
param sqlLtrWeekOfYear int = 1

@description('Allow Azure services (the Web App) through the SQL firewall. Replace with a private endpoint when the network design is decided.')
param sqlAllowAzureServices bool = true

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

@description('Storage redundancy for photos and signatures. Standard_GRS keeps a copy in the paired EU region. Cost-relevant.')
@allowed([
  'Standard_LRS'
  'Standard_ZRS'
  'Standard_GRS'
  'Standard_RAGRS'
  'Standard_GZRS'
])
param storageSku string = 'Standard_GRS'

@description('Days a deleted blob or container can be restored.')
@minValue(1)
@maxValue(365)
param blobSoftDeleteDays int = 30

@description('Days earlier versions of a blob are kept before the lifecycle rule removes them (so data-retention deletions really end).')
@minValue(1)
@maxValue(3650)
param blobVersionRetentionDays int = 90

// ---------------------------------------------------------------------------
// Monitoring and access
// ---------------------------------------------------------------------------

@description('Log Analytics retention in days.')
@minValue(30)
@maxValue(730)
param logRetentionDays int = 90

@description('E-mail addresses that receive alerts. Empty = alerts are created without a notification.')
param alertEmails string[] = []

@description('Alert when the Web App answers more than this many 5xx errors in 15 minutes.')
param http5xxThreshold int = 10

@description('Object id of an Entra group (IT partner / admins) that may set Key Vault secrets. Empty = none (assign by hand).')
param keyVaultAdminGroupObjectId string = ''

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

var suffix = uniqueString(resourceGroup().id, workloadName, environmentName)
var baseName = '${workloadName}-${environmentName}'
var logAnalyticsName = 'log-${baseName}'
var appInsightsName = 'appi-${baseName}'
var actionGroupName = 'ag-${baseName}'
var appServicePlanName = 'asp-${baseName}'
var webAppName = 'app-${baseName}-${take(suffix, 6)}'
var stagingSlotName = 'staging'
var sqlServerName = 'sql-${baseName}-${take(suffix, 6)}'
var sqlDatabaseName = 'sqldb-${baseName}'
// Storage: 3-24 lowercase letters and digits, globally unique.
var storageAccountName = take('st${replace(workloadName, '-', '')}${environmentName}${suffix}', 24)
// Key Vault: 3-24 characters, globally unique.
var keyVaultName = 'kv-${take(workloadName, 9)}-${environmentName}-${take(suffix, 5)}'
var filesContainerName = 'quality'
var keysContainerName = 'dataprotection'

var appHostName = empty(publicHostName) ? '${webAppName}.azurewebsites.net' : publicHostName
var appBaseUrl = 'https://${appHostName}'

// Built-in roles.
var roleStorageBlobDataContributor = 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
var roleKeyVaultSecretsUser = '4633458b-17de-408a-b874-0445c86b69e6'
var roleKeyVaultCryptoUser = '12338af0-0e69-4776-bea7-57ae8d297424'
var roleKeyVaultSecretsOfficer = 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'

// ---------------------------------------------------------------------------
// Monitoring
// ---------------------------------------------------------------------------

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: logAnalyticsName
  location: location
  tags: tags
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: logRetentionDays
  }
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: appInsightsName
  location: location
  tags: tags
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logAnalytics.id
    IngestionMode: 'LogAnalytics'
  }
}

resource actionGroup 'Microsoft.Insights/actionGroups@2023-01-01' = {
  name: actionGroupName
  location: 'global'
  tags: tags
  properties: {
    groupShortName: 'dafaqc'
    enabled: true
    emailReceivers: [
      for (address, i) in alertEmails: {
        name: 'email-${i}'
        emailAddress: address
        useCommonAlertSchema: true
      }
    ]
  }
}

var alertActions = [
  {
    actionGroupId: actionGroup.id
  }
]

// ---------------------------------------------------------------------------
// Storage (photos, signatures, cookie keys)
// ---------------------------------------------------------------------------

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageAccountName
  location: location
  tags: tags
  kind: 'StorageV2'
  sku: {
    name: storageSku
  }
  properties: {
    accessTier: 'Hot'
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowBlobPublicAccess: false
    // Managed identity only: no account keys, no SAS signed with them.
    allowSharedKeyAccess: false
    defaultToOAuthAuthentication: true
    allowCrossTenantReplication: false
    // Hardening step for later: private endpoint + publicNetworkAccess 'Disabled'.
    publicNetworkAccess: 'Enabled'
    networkAcls: {
      bypass: 'AzureServices'
      defaultAction: 'Allow'
    }
    encryption: {
      keySource: 'Microsoft.Storage'
      requireInfrastructureEncryption: false
      services: {
        blob: {
          enabled: true
        }
      }
    }
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    isVersioningEnabled: true
    deleteRetentionPolicy: {
      enabled: true
      days: blobSoftDeleteDays
    }
    containerDeleteRetentionPolicy: {
      enabled: true
      days: blobSoftDeleteDays
    }
  }
}

resource filesContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: filesContainerName
  properties: {
    publicAccess: 'None'
  }
}

resource keysContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: keysContainerName
  properties: {
    publicAccess: 'None'
  }
}

// Versioning protects against overwrites and mistakes; this rule makes sure a file removed by the
// data-retention job (or anonymisation) is really gone after the version period.
resource storageLifecycle 'Microsoft.Storage/storageAccounts/managementPolicies@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    policy: {
      rules: [
        {
          name: 'remove-old-versions'
          enabled: true
          type: 'Lifecycle'
          definition: {
            filters: {
              blobTypes: [
                'blockBlob'
              ]
            }
            actions: {
              version: {
                delete: {
                  daysAfterCreationGreaterThan: blobVersionRetentionDays
                }
              }
            }
          }
        }
      ]
    }
  }
}

// ---------------------------------------------------------------------------
// Key Vault (RBAC authorization, purge protection)
// ---------------------------------------------------------------------------

resource keyVault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: keyVaultName
  location: location
  tags: tags
  properties: {
    tenantId: tenant().tenantId
    sku: {
      family: 'A'
      name: 'standard'
    }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
    enablePurgeProtection: true
    // Hardening step for later: private endpoint + publicNetworkAccess 'Disabled'.
    publicNetworkAccess: 'Enabled'
    networkAcls: {
      bypass: 'AzureServices'
      defaultAction: 'Allow'
    }
  }
}

// Wraps the Data Protection keys (sign-in cookies) stored in the "dataprotection" container.
resource dataProtectionKey 'Microsoft.KeyVault/vaults/keys@2023-07-01' = {
  parent: keyVault
  name: 'dataprotection'
  properties: {
    kty: 'RSA'
    keySize: 2048
    keyOps: [
      'wrapKey'
      'unwrapKey'
    ]
  }
}

resource keyVaultOfficer 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(keyVaultAdminGroupObjectId)) {
  name: guid(keyVault.id, keyVaultAdminGroupObjectId, roleKeyVaultSecretsOfficer)
  scope: keyVault
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleKeyVaultSecretsOfficer)
    principalId: keyVaultAdminGroupObjectId
    principalType: 'Group'
  }
}

// ---------------------------------------------------------------------------
// Azure SQL (Microsoft Entra-only authentication, no SQL logins)
// ---------------------------------------------------------------------------

resource sqlServer 'Microsoft.Sql/servers@2023-08-01-preview' = {
  name: sqlServerName
  location: location
  tags: tags
  properties: {
    minimalTlsVersion: '1.2'
    // Hardening step for later: private endpoint + publicNetworkAccess 'Disabled'.
    publicNetworkAccess: 'Enabled'
    administrators: {
      administratorType: 'ActiveDirectory'
      principalType: 'Group'
      login: sqlAdminGroupName
      sid: sqlAdminGroupObjectId
      tenantId: tenant().tenantId
      azureADOnlyAuthentication: true
    }
  }
}

// 0.0.0.0 - 0.0.0.0 is Azure's convention for "Allow Azure services". Admins add their own address
// temporarily to run the grant script (docs/RUNBOOK.md).
resource sqlAllowAzure 'Microsoft.Sql/servers/firewallRules@2023-08-01-preview' = if (sqlAllowAzureServices) {
  parent: sqlServer
  name: 'AllowAllWindowsAzureIps'
  properties: {
    startIpAddress: '0.0.0.0'
    endIpAddress: '0.0.0.0'
  }
}

// One database for the whole group. Sites (DK, PL, IT, CN) are rows; access per site is enforced
// by the app. Each site's ERP database is a separate, read-only order source (Orders:Sources).
resource sqlDatabase 'Microsoft.Sql/servers/databases@2023-08-01-preview' = {
  parent: sqlServer
  name: sqlDatabaseName
  location: location
  tags: tags
  sku: {
    name: sqlDatabaseSkuName
    tier: sqlDatabaseSkuTier
  }
  properties: {
    collation: 'SQL_Latin1_General_CP1_CI_AS'
    maxSizeBytes: sqlDatabaseMaxSizeGb * 1024 * 1024 * 1024
    requestedBackupStorageRedundancy: sqlBackupRedundancy
    zoneRedundant: false
  }
}

resource sqlShortTermRetention 'Microsoft.Sql/servers/databases/backupShortTermRetentionPolicies@2023-08-01-preview' = {
  parent: sqlDatabase
  name: 'default'
  properties: {
    retentionDays: sqlPointInTimeRestoreDays
  }
}

resource sqlLongTermRetention 'Microsoft.Sql/servers/databases/backupLongTermRetentionPolicies@2023-08-01-preview' = {
  parent: sqlDatabase
  name: 'default'
  properties: {
    weeklyRetention: sqlLtrWeekly
    monthlyRetention: sqlLtrMonthly
    yearlyRetention: sqlLtrYearly
    weekOfYear: sqlLtrWeekOfYear
  }
}

// Server auditing (sign-ins, permission changes, queries by people) to Log Analytics.
resource sqlMaster 'Microsoft.Sql/servers/databases@2023-08-01-preview' existing = {
  parent: sqlServer
  name: 'master'
}

resource sqlAuditDiagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'sql-audit-to-log-analytics'
  scope: sqlMaster
  properties: {
    workspaceId: logAnalytics.id
    logs: [
      {
        category: 'SQLSecurityAuditEvents'
        enabled: true
      }
    ]
  }
}

resource sqlAuditing 'Microsoft.Sql/servers/auditingSettings@2023-08-01-preview' = {
  parent: sqlServer
  name: 'default'
  properties: {
    state: 'Enabled'
    isAzureMonitorTargetEnabled: true
    auditActionsAndGroups: [
      'SUCCESSFUL_DATABASE_AUTHENTICATION_GROUP'
      'FAILED_DATABASE_AUTHENTICATION_GROUP'
      'DATABASE_PERMISSION_CHANGE_GROUP'
      'DATABASE_PRINCIPAL_CHANGE_GROUP'
      'DATABASE_ROLE_MEMBER_CHANGE_GROUP'
      'SCHEMA_OBJECT_CHANGE_GROUP'
    ]
  }
  dependsOn: [
    sqlAuditDiagnostics
  ]
}

// ---------------------------------------------------------------------------
// App settings (shared by the production slot and the staging slot)
// ---------------------------------------------------------------------------

var roleMappingSettings = reduce(
  range(0, length(entraRoleMappings)),
  {},
  (acc, i) =>
    union(acc, {
      'Auth__Entra__RoleMappings__${i}__Group': entraRoleMappings[i].?group ?? ''
      'Auth__Entra__RoleMappings__${i}__AppRole': entraRoleMappings[i].?appRole ?? ''
      'Auth__Entra__RoleMappings__${i}__Roles': entraRoleMappings[i].roles
      'Auth__Entra__RoleMappings__${i}__Sites': entraRoleMappings[i].sites
    })
)

var secretReferenceSettings = toObject(
  items(keyVaultReferences),
  item => item.key,
  item => '@Microsoft.KeyVault(VaultName=${keyVault.name};SecretName=${item.value})'
)

var baseAppSettings = {
  ASPNETCORE_ENVIRONMENT: 'Production'
  // App Service terminates HTTPS in front of the app; this makes the app see https and the
  // client's address (sign-in redirect URIs, secure cookies, rate limits per address).
  ASPNETCORE_FORWARDEDHEADERS_ENABLED: 'true'
  APPLICATIONINSIGHTS_CONNECTION_STRING: appInsights.properties.ConnectionString
  SCM_DO_BUILD_DURING_DEPLOYMENT: 'false'

  App__BaseUrl: appBaseUrl

  Auth__Mode: 'Entra'
  Auth__BootstrapAdmins: join(bootstrapAdmins, ',')
  AzureAd__Instance: environment().authentication.loginEndpoint
  AzureAd__TenantId: entraTenantId
  AzureAd__ClientId: entraClientId
  AzureAd__CallbackPath: '/signin-oidc'
  ExternalId__Authority: externalIdAuthority
  ExternalId__ClientId: externalIdClientId
  ExternalId__CallbackPath: '/signin-supplier'

  Database__Provider: 'SqlServer'
  Database__Schema: databaseSchemaMode
  // Passwordless: the app signs in to Azure SQL with its managed identity.
  ConnectionStrings__Default: 'Server=tcp:${sqlServer.properties.fullyQualifiedDomainName},1433;Database=${sqlDatabase.name};Authentication=Active Directory Managed Identity;Encrypt=True;TrustServerCertificate=False;Connection Timeout=30;'
  Seed__DemoData: 'false'
  Seed__DemoHistory: 'false'

  Files__Provider: 'AzureBlob'
  Files__AzureBlob__ServiceUri: storage.properties.primaryEndpoints.blob
  Files__AzureBlob__Container: filesContainerName

  DataProtection__BlobUri: '${storage.properties.primaryEndpoints.blob}${keysContainerName}/keys.xml'
  DataProtection__KeyVaultKeyId: dataProtectionKey.properties.keyUri

  Email__Provider: emailProvider
  Email__Graph__Sender: emailSender

  Orders__Provider: ordersProvider

  Jobs__Enabled: 'true'
}

var appSettings = union(baseAppSettings, roleMappingSettings, extraAppSettings, secretReferenceSettings)

// ---------------------------------------------------------------------------
// App Service (Linux, .NET 10)
// ---------------------------------------------------------------------------

resource appServicePlan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: appServicePlanName
  location: location
  tags: tags
  kind: 'linux'
  sku: {
    name: appServicePlanSku
    capacity: appServicePlanCapacity
  }
  properties: {
    reserved: true
  }
}

var siteConfig = {
  linuxFxVersion: 'DOTNETCORE|10.0'
  appCommandLine: 'dotnet Dafa.Quality.Api.dll'
  alwaysOn: true
  http20Enabled: true
  minTlsVersion: '1.2'
  scmMinTlsVersion: '1.2'
  ftpsState: 'Disabled'
  healthCheckPath: '/healthz'
  use32BitWorkerProcess: false
}

resource webApp 'Microsoft.Web/sites@2023-12-01' = {
  name: webAppName
  location: location
  tags: tags
  kind: 'app,linux'
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    serverFarmId: appServicePlan.id
    httpsOnly: true
    clientAffinityEnabled: false
    publicNetworkAccess: 'Enabled'
    siteConfig: siteConfig
  }
}

resource webAppSettings 'Microsoft.Web/sites/config@2023-12-01' = {
  parent: webApp
  name: 'appsettings'
  properties: appSettings
}

// Settings that stay with their slot when slots are swapped: background jobs run only in production.
resource webAppSlotSettings 'Microsoft.Web/sites/config@2023-12-01' = {
  parent: webApp
  name: 'slotConfigNames'
  properties: {
    appSettingNames: [
      'Jobs__Enabled'
    ]
  }
}

// Deployments use Entra identities (GitHub OIDC), never basic publishing credentials.
resource webAppFtpPolicy 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2023-12-01' = {
  parent: webApp
  name: 'ftp'
  properties: {
    allow: false
  }
}

resource webAppScmPolicy 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2023-12-01' = {
  parent: webApp
  name: 'scm'
  properties: {
    allow: false
  }
}

resource stagingSlot 'Microsoft.Web/sites/slots@2023-12-01' = if (enableStagingSlot) {
  parent: webApp
  name: stagingSlotName
  location: location
  tags: tags
  kind: 'app,linux'
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    serverFarmId: appServicePlan.id
    httpsOnly: true
    clientAffinityEnabled: false
    publicNetworkAccess: 'Enabled'
    siteConfig: siteConfig
  }
}

resource stagingSlotSettings 'Microsoft.Web/sites/slots/config@2023-12-01' = if (enableStagingSlot) {
  parent: stagingSlot
  name: 'appsettings'
  properties: union(appSettings, {
    // The staging copy shares the database: it must not send e-mails or run jobs twice.
    Jobs__Enabled: 'false'
  })
}

resource stagingFtpPolicy 'Microsoft.Web/sites/slots/basicPublishingCredentialsPolicies@2023-12-01' = if (enableStagingSlot) {
  parent: stagingSlot
  name: 'ftp'
  properties: {
    allow: false
  }
}

resource stagingScmPolicy 'Microsoft.Web/sites/slots/basicPublishingCredentialsPolicies@2023-12-01' = if (enableStagingSlot) {
  parent: stagingSlot
  name: 'scm'
  properties: {
    allow: false
  }
}

// ---------------------------------------------------------------------------
// Access for the app identities (production slot and, if any, staging slot)
// ---------------------------------------------------------------------------

resource appBlobAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, webApp.id, roleStorageBlobDataContributor)
  scope: storage
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleStorageBlobDataContributor)
    principalId: webApp.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

resource appSecretsAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(keyVault.id, webApp.id, roleKeyVaultSecretsUser)
  scope: keyVault
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleKeyVaultSecretsUser)
    principalId: webApp.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

resource appKeyAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(dataProtectionKey.id, webApp.id, roleKeyVaultCryptoUser)
  scope: dataProtectionKey
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleKeyVaultCryptoUser)
    principalId: webApp.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

resource slotBlobAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (enableStagingSlot) {
  name: guid(storage.id, '${webApp.id}/slots/${stagingSlotName}', roleStorageBlobDataContributor)
  scope: storage
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleStorageBlobDataContributor)
    principalId: stagingSlot.?identity.?principalId ?? ''
    principalType: 'ServicePrincipal'
  }
}

resource slotSecretsAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (enableStagingSlot) {
  name: guid(keyVault.id, '${webApp.id}/slots/${stagingSlotName}', roleKeyVaultSecretsUser)
  scope: keyVault
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleKeyVaultSecretsUser)
    principalId: stagingSlot.?identity.?principalId ?? ''
    principalType: 'ServicePrincipal'
  }
}

resource slotKeyAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (enableStagingSlot) {
  name: guid(dataProtectionKey.id, '${webApp.id}/slots/${stagingSlotName}', roleKeyVaultCryptoUser)
  scope: dataProtectionKey
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleKeyVaultCryptoUser)
    principalId: stagingSlot.?identity.?principalId ?? ''
    principalType: 'ServicePrincipal'
  }
}

// ---------------------------------------------------------------------------
// Diagnostics to Log Analytics
// ---------------------------------------------------------------------------

resource webAppDiagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'to-log-analytics'
  scope: webApp
  properties: {
    workspaceId: logAnalytics.id
    logs: [
      {
        category: 'AppServiceHTTPLogs'
        enabled: true
      }
      {
        category: 'AppServiceConsoleLogs'
        enabled: true
      }
      {
        category: 'AppServiceAppLogs'
        enabled: true
      }
      {
        category: 'AppServicePlatformLogs'
        enabled: true
      }
    ]
    metrics: [
      {
        category: 'AllMetrics'
        enabled: true
      }
    ]
  }
}

resource keyVaultDiagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'to-log-analytics'
  scope: keyVault
  properties: {
    workspaceId: logAnalytics.id
    logs: [
      {
        category: 'AuditEvent'
        enabled: true
      }
    ]
  }
}

// ---------------------------------------------------------------------------
// Availability test and alerts
// ---------------------------------------------------------------------------

var availabilityTestName = 'webtest-${baseName}-ready'

// Opens /healthz/ready (app and database answer) every 5 minutes from three European locations.
resource availabilityTest 'Microsoft.Insights/webtests@2022-06-15' = {
  name: availabilityTestName
  location: location
  tags: union(tags, {
    'hidden-link:${appInsights.id}': 'Resource'
  })
  kind: 'standard'
  properties: {
    SyntheticMonitorId: availabilityTestName
    Name: 'DAFA Quality ready (/healthz/ready)'
    Enabled: true
    Frequency: 300
    Timeout: 30
    Kind: 'standard'
    RetryEnabled: true
    Locations: [
      {
        Id: 'emea-nl-ams-azr'
      }
      {
        Id: 'emea-gb-db3-azr'
      }
      {
        Id: 'emea-fr-pra-edge'
      }
    ]
    Request: {
      RequestUrl: '${appBaseUrl}/healthz/ready'
      HttpVerb: 'GET'
      ParseDependentRequests: false
    }
    ValidationRules: {
      ExpectedHttpStatusCode: 200
      SSLCheck: true
      SSLCertRemainingLifetimeCheck: 14
    }
  }
}

resource availabilityAlert 'Microsoft.Insights/metricAlerts@2018-03-01' = {
  name: 'alert-${baseName}-unavailable'
  location: 'global'
  tags: tags
  properties: {
    description: 'DAFA Quality does not answer /healthz/ready (app or database down) from 2 of 3 locations.'
    severity: 1
    enabled: true
    scopes: [
      availabilityTest.id
      appInsights.id
    ]
    evaluationFrequency: 'PT5M'
    windowSize: 'PT15M'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.WebtestLocationAvailabilityCriteria'
      webTestId: availabilityTest.id
      componentId: appInsights.id
      failedLocationCount: 2
    }
    actions: alertActions
  }
}

resource healthAlert 'Microsoft.Insights/metricAlerts@2018-03-01' = {
  name: 'alert-${baseName}-health-check'
  location: 'global'
  tags: tags
  properties: {
    description: 'App Service health check (/healthz) reports unhealthy instances.'
    severity: 1
    enabled: true
    scopes: [
      webApp.id
    ]
    evaluationFrequency: 'PT5M'
    windowSize: 'PT15M'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          name: 'HealthCheckStatus'
          criterionType: 'StaticThresholdCriterion'
          metricName: 'HealthCheckStatus'
          metricNamespace: 'Microsoft.Web/sites'
          operator: 'LessThan'
          threshold: 100
          timeAggregation: 'Average'
        }
      ]
    }
    actions: alertActions
  }
}

resource http5xxAlert 'Microsoft.Insights/metricAlerts@2018-03-01' = {
  name: 'alert-${baseName}-http-5xx'
  location: 'global'
  tags: tags
  properties: {
    description: 'More than ${http5xxThreshold} server errors (HTTP 5xx) in 15 minutes.'
    severity: 2
    enabled: true
    scopes: [
      webApp.id
    ]
    evaluationFrequency: 'PT5M'
    windowSize: 'PT15M'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          name: 'Http5xx'
          criterionType: 'StaticThresholdCriterion'
          metricName: 'Http5xx'
          metricNamespace: 'Microsoft.Web/sites'
          operator: 'GreaterThan'
          threshold: http5xxThreshold
          timeAggregation: 'Total'
        }
      ]
    }
    actions: alertActions
  }
}

resource sqlCpuAlert 'Microsoft.Insights/metricAlerts@2018-03-01' = {
  name: 'alert-${baseName}-sql-cpu'
  location: 'global'
  tags: tags
  properties: {
    description: 'The database is above 90% CPU for 30 minutes: consider a larger SKU.'
    severity: 3
    enabled: true
    scopes: [
      sqlDatabase.id
    ]
    evaluationFrequency: 'PT15M'
    windowSize: 'PT30M'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          name: 'cpu'
          criterionType: 'StaticThresholdCriterion'
          metricName: 'cpu_percent'
          metricNamespace: 'Microsoft.Sql/servers/databases'
          operator: 'GreaterThan'
          threshold: 90
          timeAggregation: 'Average'
        }
      ]
    }
    actions: alertActions
  }
}

// The app writes these fixed messages (src/api/Dafa.Quality.Core/Services/CoreServices.cs):
//   "Background job failed: <job>. <error>"           a job threw (order sync, e-mail, CAPA reminders, retention ...)
//   "E-mail sending gave up: message <id> after 5 ..." an outbox e-mail failed five times and is not retried
resource jobFailedAlert 'Microsoft.Insights/scheduledQueryRules@2023-03-15-preview' = {
  name: 'alert-${baseName}-job-failed'
  location: location
  tags: tags
  properties: {
    displayName: 'DAFA Quality: background job failed'
    description: 'A background job failed. See Settings > System (job log) in the app and the log entry for the reason.'
    severity: 2
    enabled: true
    scopes: [
      logAnalytics.id
    ]
    evaluationFrequency: 'PT15M'
    windowSize: 'PT15M'
    criteria: {
      allOf: [
        {
          query: 'AppTraces | where Message startswith "Background job failed"'
          timeAggregation: 'Count'
          operator: 'GreaterThan'
          threshold: 0
          failingPeriods: {
            numberOfEvaluationPeriods: 1
            minFailingPeriodsToAlert: 1
          }
        }
      ]
    }
    autoMitigate: false
    actions: {
      actionGroups: [
        actionGroup.id
      ]
    }
  }
}

resource emailFailedAlert 'Microsoft.Insights/scheduledQueryRules@2023-03-15-preview' = {
  name: 'alert-${baseName}-email-failed'
  location: location
  tags: tags
  properties: {
    displayName: 'DAFA Quality: e-mail could not be sent'
    description: 'An outbox e-mail failed five times and is no longer retried. See Settings > System > E-mail outbox.'
    severity: 2
    enabled: true
    scopes: [
      logAnalytics.id
    ]
    evaluationFrequency: 'PT1H'
    windowSize: 'PT1H'
    criteria: {
      allOf: [
        {
          query: 'AppTraces | where Message startswith "E-mail sending gave up"'
          timeAggregation: 'Count'
          operator: 'GreaterThan'
          threshold: 0
          failingPeriods: {
            numberOfEvaluationPeriods: 1
            minFailingPeriodsToAlert: 1
          }
        }
      ]
    }
    autoMitigate: false
    actions: {
      actionGroups: [
        actionGroup.id
      ]
    }
  }
}

// ---------------------------------------------------------------------------
// Outputs (no secrets)
// ---------------------------------------------------------------------------

output webAppName string = webApp.name
output webAppDefaultHostName string = webApp.properties.defaultHostName
output stagingSlotHostName string = stagingSlot.?properties.?defaultHostName ?? ''
output appBaseUrl string = appBaseUrl
output webAppPrincipalId string = webApp.identity.principalId
output stagingSlotPrincipalId string = stagingSlot.?identity.?principalId ?? ''
output sqlServerName string = sqlServer.name
output sqlServerFqdn string = sqlServer.properties.fullyQualifiedDomainName
output sqlDatabaseName string = sqlDatabase.name
output storageAccountName string = storage.name
output keyVaultName string = keyVault.name
output keyVaultUri string = keyVault.properties.vaultUri
output applicationInsightsName string = appInsights.name

@description('Run as a member of the SQL admin group, connected to the application database (docs/RUNBOOK.md, step 4).')
output sqlGrantScript string = join(
  concat(
    [
      'CREATE USER [${webApp.name}] FROM EXTERNAL PROVIDER;'
      'ALTER ROLE db_datareader ADD MEMBER [${webApp.name}];'
      'ALTER ROLE db_datawriter ADD MEMBER [${webApp.name}];'
      'ALTER ROLE db_ddladmin ADD MEMBER [${webApp.name}];'
    ],
    enableStagingSlot
      ? [
          'CREATE USER [${webApp.name}/slots/${stagingSlotName}] FROM EXTERNAL PROVIDER;'
          'ALTER ROLE db_datareader ADD MEMBER [${webApp.name}/slots/${stagingSlotName}];'
          'ALTER ROLE db_datawriter ADD MEMBER [${webApp.name}/slots/${stagingSlotName}];'
          'ALTER ROLE db_ddladmin ADD MEMBER [${webApp.name}/slots/${stagingSlotName}];'
        ]
      : []
  ),
  '\n'
)
