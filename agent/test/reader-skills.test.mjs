import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js'
import {createServer} from '../mcp.mjs'
import {selectedSkills,skills} from '../reader-skills.mjs'
import {previewSkill} from '../skill-preview.mjs'

test('guest, defaults, opt-out and deduplicated allowlist',()=>{
  assert.deepEqual(selectedSkills(null),[])
  assert.equal(new Set(skills.map(s=>s.id)).size, skills.length)
  assert.equal(selectedSkills({}).length,3)
  assert.deepEqual(selectedSkills({skills:[]}),[])
  assert.deepEqual(selectedSkills({skills:['risk','other','risk']}).map(s=>s.id),['risk'])
})
test('isolated MCP connections expose only enabled workflows and resources', async t=>{
  async function connect(reader){
    const host=createServer(()=>assert.fail('unexpected dataset access'), {reader,offline:true})
    const client=new Client({name:'test-reader', version:'1.0.0'})
    const [front, back]=InMemoryTransport.createLinkedPair()
    t.after(async()=>{await client.close();await host.close()})
    await host.connect(back)
    await client.connect(front)
    return client
  }
  const [a,b,guest]=await Promise.all([connect({skills:['factor']}),connect({skills:['credit']}),connect(null)])
  const url='finpaperradar://skills/iqf-factor/SKILL.md'
  assert.deepEqual((await a.listPrompts()).prompts.map(p=>p.name),['iqf-factor'])
  assert.deepEqual((await b.listPrompts()).prompts.map(p=>p.name),['iqf-credit'])
  assert.match((await a.readResource({uri:url})).contents[0].text,/前视偏差/)
  assert.match((await a.getPrompt({name:'iqf-factor'})).messages[0].content.text,/前视偏差/)
  await assert.rejects(b.readResource({uri:url}))
  await assert.rejects(b.getPrompt({name:'iqf-factor'}))
  assert.equal(guest.getServerCapabilities().prompts,undefined)
  assert.equal((await guest.listResources()).resources.some(s=>s.uri===url),false)
  assert.deepEqual((await guest.listTools()).tools.map(x=>x.name),(await a.listTools()).tools.map(x=>x.name))
})
test('local UI reads the selected MCP prompt and rejects removed skills',async()=>{
  assert.match(await previewSkill({skills:['review'],language:'en'},'review'),/Group papers/)
  await assert.rejects(previewSkill({skills:['causal']},'review'))
  await assert.rejects(previewSkill(null,'review'))
})
