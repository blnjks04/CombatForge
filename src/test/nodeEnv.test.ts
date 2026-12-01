// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createDefaultProject } from '../data/presets/defaultPresets';
import { parseProjectJSON, serializeProject } from '../lib/projectIO';

/**
 * Pins that the shared test setup works without a DOM, so headless code (the MCP server, GLB reading) can be tested in
 * the environment it really runs in.
 */
describe('node test environment', () => {
  it('has no window and still runs the shared libs', () => {
    expect(typeof window).toBe('undefined');
    const project = createDefaultProject();
    const parsed = parseProjectJSON(serializeProject(project));
    expect(parsed.ok).toBe(true);
  });
});