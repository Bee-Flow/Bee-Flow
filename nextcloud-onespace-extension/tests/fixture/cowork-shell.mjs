// SPDX-License-Identifier: AGPL-3.0-or-later
// Build the real extension UI in memory. Only the OneSpace host, app menu
// and the outer AppAPI frame are fixtures. The caller supplies the inner hub.
import {existsSync,readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {chromium,firefox,webkit} from 'playwright'
import {build} from 'vite'

const root=fileURLToPath(new URL('../../',import.meta.url))
const [bundle]=await build({
  configFile:false,root,logLevel:'error',define:{'process.env.NODE_ENV':JSON.stringify('production')},
  build:{write:false,lib:{entry:'src/assistant/bee.js',name:'PanelFixture',formats:['iife']}},
})
const local=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
export const launch=()=>(process.env.BROWSER==='webkit'?webkit.launch({executablePath:process.env.WEBKIT_PATH})
  :process.env.BROWSER==='firefox'?firefox.launch()
  :chromium.launch({executablePath:process.env.CHROMIUM_PATH||(existsSync(local)?local:undefined)}))
const origin='https://onespace.invalid'
const id='app_api_bee_flow_main'
const app='/apps/app_api/embedded/bee_flow/main'
const compose='/apps/app_api/proxy/bee_flow/index.html'
const state={user:'demo',panel:{id,provider:'onespace_beeflow'},links:{[id]:app},apps:[{id,app:'app_api',href:app}]}
const integrated=readFileSync(root+'onespace_beeflow/css/integrations.css','utf8')
const style='body{--wp-paper:white;--wp-ink:#111;--wp-font:sans-serif;--wp-line:#888;--wp-base:#1859ba;--wp-rail-width:0px;--wp-shell-offset:48px;--wp-bottom:0px}#content{width:330px}.wp-assistant-logo{width:20px}#wp-bee-panel iframe{min-height:110px}'
const css=style+'body{--header-height:48px;margin:0}#header{height:48px}#content{width:245px}#content button{margin:5px}'
const home='<!doctype html><style>'+integrated+css+'</style><body class="wp-shell wp-modern" id="body-user">'+
  '<header id="header"><div class="header-end"></div></header><main id="content">'+
  '<div id="onespace-home"><div class="wp-resume"><div class="wp-caption"><div><strong>Alpha.md</strong><span>Project</span></div></div></div></div>'+
  '<div id="wp-planner"><div class="pl-card-title"><button id="sensitive">Design the sign-in flow</button></div>'+
  '<button id="board">Bord</button><button id="review">Overzicht</button><button id="today">Vandaag</button>'+
  '<input type="text" data-pl-field="title"><input id="hidden-value" type="password" hidden>'+
  '<button data-sensitive id="denied">Gedeeld geheim</button></div></main></body>'
const outer='<!doctype html><style>html,body,#content,iframe{border:none;margin:0;width:100%;height:100%;display:block}</style><body class="wp-pane" data-wp-app="app_api"><script>window._nc_initial_state=new Map([["#initial-state-onespace-navigation",'+JSON.stringify(state)+']])</script><div id="content"><iframe src="'+compose+'"></iframe></div>'
export {bundle,origin,state,app,compose,home,outer}
