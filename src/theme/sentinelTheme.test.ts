import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SEMANTIC_STATUS_COLORS,
  SEMANTIC_STATUS_SPECS,
  SENTINEL_CHART_THEME,
  SENTINEL_THEME,
} from './sentinelTheme';

test('SENTINEL Graphite + Orange palette tokens match exact specification', () => {
  assert.equal(SENTINEL_THEME.brandName, 'SENTINEL');
  assert.equal(SENTINEL_THEME.canvas, '#111111');
  assert.equal(SENTINEL_THEME.sidebar, '#1C1C1C');
  assert.equal(SENTINEL_THEME.surface, '#292929');
  assert.equal(SENTINEL_THEME.accent, '#F97316');
  assert.equal(SENTINEL_THEME.textPrimary, '#F5F5F5');
  assert.equal(SENTINEL_THEME.textSecondary, '#B3B3B3');
  assert.equal(SENTINEL_THEME.border, '#383838');
});

test('Semantic status palette enforces distinct green, orange, red, blue, and grey tokens with labels', () => {
  assert.equal(SEMANTIC_STATUS_COLORS.operational, '#22C55E');
  assert.equal(SEMANTIC_STATUS_COLORS.success, '#22C55E');
  assert.equal(SEMANTIC_STATUS_COLORS.warning, '#F97316');
  assert.equal(SEMANTIC_STATUS_COLORS.critical, '#EF4444');
  assert.equal(SEMANTIC_STATUS_COLORS.information, '#3B82F6');
  assert.equal(SEMANTIC_STATUS_COLORS.unknown, '#9CA3AF');

  for (const spec of Object.values(SEMANTIC_STATUS_SPECS)) {
    assert.ok(spec.label.length > 0, `Status ${spec.key} must have a readable label`);
    assert.ok(spec.hex.startsWith('#'), `Status ${spec.key} must have a valid hex`);
  }

  assert.equal(SENTINEL_CHART_THEME.series.critical, '#EF4444');
  assert.equal(SENTINEL_CHART_THEME.series.warning, '#F97316');
  assert.equal(SENTINEL_CHART_THEME.series.information, '#3B82F6');
  assert.equal(SENTINEL_CHART_THEME.series.operational, '#22C55E');
});
