import {defineConfig} from '@playwright/test';

const port = 19831;
const origin = 'http://127.0.0.1:' + port;

export default defineConfig({
  testDir:'./e2e',
  // All browser suites control one offline host and share its saved round.
  workers:1,
  timeout:65_000,
  use:{
    baseURL:origin,
    viewport:{width:1600,height:1000},
    launchOptions:{executablePath:process.env.BOOTH_TEST_CHROMIUM || undefined}
  },
  webServer:{
    command:'node e2e/fixture-server.js',
    url:origin+'/api/health',
    env:{PORT:String(port)},
    reuseExistingServer:false
  }
});
