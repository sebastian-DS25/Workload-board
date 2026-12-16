import { PublicClientApplication } from "@azure/msal-browser";

export const msal = new PublicClientApplication({
  auth: {
    clientId: "4a672cb5-a181-40b6-9063-5ce585cbd866",
    authority: "https://login.microsoftonline.com/ed5d5f47-52dd-48af-90ca-f7bd83624eb9",
    redirectUri: window.location.origin,
  },
  cache: { cacheLocation: "localStorage" },
});

const SCOPES = ["openid", "profile", "User.Read"];

// Kaldes ved opstart. Er man ikke logget ind, sendes man til Microsoft.
export async function initAuth() {
  await msal.initialize();
  const result = await msal.handleRedirectPromise();
  if (result?.account) msal.setActiveAccount(result.account);

  const account = msal.getActiveAccount() || msal.getAllAccounts()[0];
  if (!account) {
    await msal.loginRedirect({ scopes: SCOPES });
    return null;
  }
  msal.setActiveAccount(account);
  return account;
}

// Token der sendes med til API'et
export async function getIdToken(forceRefresh = false) {
  const account = msal.getActiveAccount();
  try {
    const r = await msal.acquireTokenSilent({ scopes: SCOPES, account, forceRefresh });
    return r.idToken;
  } catch {
    await msal.acquireTokenRedirect({ scopes: SCOPES, account });
    return null;
  }
}