using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.Identity.Web;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;

namespace Dafa.Quality.Api.Auth;

public static class EntraAuthExtensions
{
    /// <summary>
    /// PRODUCTION MODE (Auth:Mode=Entra). NOT exercised in the test environment.
    /// Microsoft.Identity.Web OpenID Connect sign-in with a cookie session, configured from the
    /// AzureAd section (Instance, TenantId, ClientId, ClientSecret, CallbackPath).
    /// API calls without a session get 401; the SPA then sends the browser to /api/auth/login.
    /// At each sign-in the user is found or created, the Entra group mapping is applied
    /// (Auth:Entra:RoleMappings) and the sign-in is audited (<see cref="InternalSignInHandler"/>).
    /// When the ExternalId section is configured, suppliers sign in with a second OpenID Connect
    /// scheme (<see cref="SupplierAuthExtensions"/>) into the same cookie session.
    /// This is the only file that references Microsoft.Identity.Web.
    /// </summary>
    public static IServiceCollection AddEntraAuth(this IServiceCollection services, IConfiguration configuration, IHostEnvironment environment)
    {
        var builder = services.AddAuthentication(options =>
        {
            options.DefaultScheme = CookieAuthenticationDefaults.AuthenticationScheme;
            options.DefaultChallengeScheme = OpenIdConnectDefaults.AuthenticationScheme;
        });
        builder.AddMicrosoftIdentityWebApp(configuration.GetSection("AzureAd"));
        if (SupplierAuthExtensions.IsConfigured(configuration))
        {
            builder.AddSupplierExternalId(configuration);
        }

        services.Configure<CookieAuthenticationOptions>(CookieAuthenticationDefaults.AuthenticationScheme, options =>
        {
            CookieSetup.Configure(options, configuration, environment);
        });

        services.PostConfigure<OpenIdConnectOptions>(OpenIdConnectDefaults.AuthenticationScheme, options =>
        {
            var previousRedirect = options.Events.OnRedirectToIdentityProvider;
            options.Events.OnRedirectToIdentityProvider = async context =>
            {
                var path = context.Request.Path;
                if (path.StartsWithSegments("/api") && !path.StartsWithSegments("/api/auth/login"))
                {
                    // An API call must not be redirected to the sign-in page.
                    context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                    context.HandleResponse();
                    return;
                }
                if (previousRedirect is not null)
                {
                    await previousRedirect(context);
                }
            };

            var previousValidated = options.Events.OnTokenValidated;
            options.Events.OnTokenValidated = async context =>
            {
                if (previousValidated is not null)
                {
                    await previousValidated(context);
                }
                if (context.Result is not null || context.Principal is null)
                {
                    return;
                }
                var handler = context.HttpContext.RequestServices.GetRequiredService<InternalSignInHandler>();
                await handler.SignedInAsync(context.Principal, context.HttpContext.RequestAborted);
            };

            var previousFailure = options.Events.OnRemoteFailure;
            options.Events.OnRemoteFailure = async context =>
            {
                if (previousFailure is not null)
                {
                    await previousFailure(context);
                    if (context.Result is not null)
                    {
                        return;
                    }
                }
                var handler = context.HttpContext.RequestServices.GetRequiredService<InternalSignInHandler>();
                await handler.FailedAsync(context.Failure?.Message, CancellationToken.None);
                context.Response.Redirect("/?signin=failed");
                context.HandleResponse();
            };
        });

        return services;
    }
}

/// <summary>
/// Supplier sign-in with Microsoft Entra External ID (brief §2): a second OpenID Connect scheme
/// in Entra mode, configured from the ExternalId section (Authority, ClientId, ClientSecret,
/// CallbackPath). The user sets and resets the password in External ID's own pages (self-service
/// password reset, lockout and e-mail verification are External ID's); the app keeps no password.
/// After sign-in the session is the same cookie as for internal users.
/// </summary>
public static class SupplierAuthExtensions
{
    public const string Scheme = "ExternalId";
    public const string DefaultCallbackPath = "/signin-supplier";

    public static bool IsConfigured(IConfiguration configuration) =>
        !string.IsNullOrWhiteSpace(configuration["ExternalId:Authority"]) && !string.IsNullOrWhiteSpace(configuration["ExternalId:ClientId"]);

    public static AuthenticationBuilder AddSupplierExternalId(this AuthenticationBuilder builder, IConfiguration configuration)
    {
        var section = configuration.GetSection("ExternalId");
        return builder.AddOpenIdConnect(Scheme, options =>
        {
            options.Authority = section["Authority"];
            options.ClientId = section["ClientId"];
            options.ClientSecret = section["ClientSecret"];
            options.CallbackPath = string.IsNullOrWhiteSpace(section["CallbackPath"]) ? DefaultCallbackPath : section["CallbackPath"];
            options.SignedOutCallbackPath = "/signout-callback-supplier";
            options.ResponseType = OpenIdConnectResponseType.Code;
            options.UsePkce = true;
            options.SignInScheme = CookieAuthenticationDefaults.AuthenticationScheme;
            options.MapInboundClaims = false;
            options.SaveTokens = false;
            options.GetClaimsFromUserInfoEndpoint = false;
            options.Scope.Clear();
            options.Scope.Add("openid");
            options.Scope.Add("profile");
            options.Scope.Add("email");
            options.Events = new OpenIdConnectEvents
            {
                OnRedirectToIdentityProvider = context =>
                {
                    var path = context.Request.Path;
                    if (path.StartsWithSegments("/api") && !path.StartsWithSegments("/api/auth/supplier"))
                    {
                        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                        context.HandleResponse();
                        return Task.CompletedTask;
                    }
                    if (context.Properties.Items.TryGetValue("login_hint", out var hint) && !string.IsNullOrEmpty(hint))
                    {
                        context.ProtocolMessage.LoginHint = hint;
                    }
                    return Task.CompletedTask;
                },
                OnTokenValidated = async context =>
                {
                    string? token = null;
                    if (context.Properties is not null && context.Properties.Items.TryGetValue(SupplierSignInHandler.InviteItem, out var value))
                    {
                        token = value;
                        // The token must not live on in the session cookie.
                        context.Properties.Items.Remove(SupplierSignInHandler.InviteItem);
                        context.Properties.Items.Remove("login_hint");
                    }
                    var handler = context.HttpContext.RequestServices.GetRequiredService<SupplierSignInHandler>();
                    var principal = context.Principal is null ? null : await handler.CompleteAsync(context.Principal, token, context.HttpContext.RequestAborted);
                    if (principal is null)
                    {
                        context.Fail("The supplier sign-in was refused.");
                        return;
                    }
                    context.Principal = principal;
                },
                OnRemoteFailure = async context =>
                {
                    var handler = context.HttpContext.RequestServices.GetRequiredService<SupplierSignInHandler>();
                    if (context.Failure?.Message != "The supplier sign-in was refused.")
                    {
                        await handler.FailedAsync(context.Failure?.Message, CancellationToken.None);
                    }
                    // One answer for every refusal: the screen does not say whether an account exists.
                    context.Response.Redirect("/?signin=supplier-failed");
                    context.HandleResponse();
                }
            };
        });
    }
}
