import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createBotMemoryMcp } from './botmux-mcp.js';

await createBotMemoryMcp().connect(new StdioServerTransport());
