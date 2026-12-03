export function toolSeoAdPlan(pathname, { showResponsiveAd = true } = {}) {
  const isLocalAgentPage = pathname === "/local-agent";

  return {
    native: isLocalAgentPage,
    responsive: Boolean(showResponsiveAd && !isLocalAgentPage),
    secondary: Boolean(showResponsiveAd && !isLocalAgentPage),
  };
}
