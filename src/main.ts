import { mount } from 'svelte';
import { version } from '../package.json';
import App from './App.svelte';
import './app.css';

// The guide and footer are static HTML. Mount the interactive workbench before them.
mount(App, {
  target: document.getElementById('app')!,
  anchor: document.getElementById('guide')!,
  props: { version },
});
