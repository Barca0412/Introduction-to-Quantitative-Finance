// Development-only MCP client/server pair. No listener, client credentials,
// external calls or changes to an installed AI tool.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { registerReaderSkills } from './reader-skills.mjs'

export async function previewSkill(reader, id) {
  const host = new McpServer({name:'iqf-skill-preview', version:'1.0.0'})
  const client = new Client({name:'local-reader',version:'1.0.0'})
  registerReaderSkills(host, reader)
  const [front, back] = InMemoryTransport.createLinkedPair()
  try {
    await host.connect(back)
    await client.connect(front)
    const name = 'iqf-' + id
    const list = await client.listPrompts()
    if (!list.prompts.some(p => p.name === name)) throw new Error('Skill not enabled')
    const prompt = await client.getPrompt({name})
    return prompt.messages[0].content.text
  } finally {
    await client.close()
    await host.close()
  }
}
