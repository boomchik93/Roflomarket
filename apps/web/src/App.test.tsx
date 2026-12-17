import { test, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { App } from './App';

test('renders application placeholder', () => {
  expect(renderToStaticMarkup(<App />)).toContain('Roflomarket');
});
