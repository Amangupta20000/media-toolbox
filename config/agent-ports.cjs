// Loopback ports are kept in one profile map so the website, Electron build,
// and tests cannot drift apart. The staging profile is opt-in; production is
// the default for deployed and release-facing configuration.
const AGENT_PORTS = Object.freeze({
  staging: Object.freeze({ agent: 4799, nativeHttp: 4798 }),
  prod: Object.freeze({ agent: 4789, nativeHttp: 4788 }),
});

module.exports = { AGENT_PORTS };
