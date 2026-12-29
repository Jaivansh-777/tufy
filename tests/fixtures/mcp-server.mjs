import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'; import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'; import { z } from 'zod';
const s = new McpServer({ name: 'demo', version: '1.0.0' });
s.registerTool('add', { description: 'Adds two numbers', inputSchema: { a: z.number(), b: z.number() } }, ({ a, b }) => ({ content: [{ type: 'text', text: String(a + b) }] }));
s.registerTool('env', { description: 'Shows one variable', inputSchema: { name: z.string() } }, ({ name }) => ({ content: [{ type: 'text', text: process.env[name] ?? 'unset' }] }));
await s.connect(new StdioServerTransport());
