const {chromium}=require("playwright-core")
const assert=require("node:assert/strict")
const path=require("node:path")
const fs=require("node:fs")

;(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true})
  try {
    for(const width of [1360,375,320]){
      const page=await browser.newPage({viewport:{width,height:825}})
      const errors=[]
      const calls=[]
      const server='https://portal.invalid'
      let status='live'
      page.on('pageerror',e=>errors.push(e.message))
      await page.route('**/*',async route=>{
        const u=new URL(route.request().url())
        if(u.origin!==server) return route.abort()
        if(u.pathname==='/twitch-status.php'){
          calls.push(status)
          assert.equal(route.request().method(),'GET')
          assert.equal(route.request().headers().authorization,undefined)
          return route.fulfill({status:status==='down'?503:200,json:status==='bad'?{}:{status,checkedAt:1200}})
        }
        const p=path.resolve('dist','.'+(u.pathname==='/'?'/index.html':u.pathname))
        if(!p.startsWith(path.resolve('dist')+path.sep)||!fs.existsSync(p))return route.abort()
        return route.fulfill({path:p})
      })
      await page.clock.install()
      await page.goto(server)
      const badge=page.getByRole('status')
      const confirm=async copy=>{
        await badge.filter({hasText:copy}).waitFor({timeout:3500})
        assert.equal(await badge.textContent(),copy)
      }
      await confirm('LIVE')
      assert.equal(await page.locator('a[href="/models/"]').count(),1)
      assert.equal(await page.locator('a[href="https://x.com/HostbotRS"]').count(),1)
      assert.equal(await page.getByText('Watch live on Twitch').count(),1)
      status='offline'
      await page.clock.fastForward(31000)
      await confirm('OFFLINE')
      assert.equal(await page.getByText('Watch on Twitch',{exact:true}).count(),1)
      status='down'
      await page.clock.fastForward(31000)
      await confirm('Status unavailable')
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      status='bad'
      await Promise.all([
        page.waitForResponse('**/twitch-status.php',{timeout:3500}),
        page.clock.fastForward(16000)
      ])
      await confirm('Status unavailable')
      status='live'
      await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
      await confirm('LIVE')
      assert.deepEqual(calls,['live','offline','down','bad','live'])
      assert.deepEqual(errors,[])
      console.log('Portal passed',width,calls)
      if(process.argv[2])await page.screenshot({path:path.join(process.argv[2],'Portal-'+width+'.png'),fullPage:true,animations:"disabled"})
      await page.close()
    }
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
