const { withXcodeProject } = require('expo/config-plugins');

/** Select the AppIcon asset set generated from the configured PNG icon. */
module.exports = function withIosAppIcon(config) {
  return withXcodeProject(config, (nextConfig) => {
    const buildConfigurations = nextConfig.modResults.pbxXCBuildConfigurationSection();

    for (const buildConfiguration of Object.values(buildConfigurations)) {
      if (buildConfiguration?.buildSettings?.ASSETCATALOG_COMPILER_APPICON_NAME) {
        buildConfiguration.buildSettings.ASSETCATALOG_COMPILER_APPICON_NAME = 'AppIcon';
      }
    }

    return nextConfig;
  });
};
