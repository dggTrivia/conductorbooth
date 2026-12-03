import {defineConfig} from '@playwright/test';

const port = 19831;
const origin = 'http://127.0.0.1:' + port;

export default defineConfig({
  testDir:'./e2e',
  timeout:35_000,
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
