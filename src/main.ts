import { mount } from 'svelte';
import { version } from '../package.json';
import App from './App.svelte';
import './app.css';

mount(App, { target: document.getElementById('app')!, props: { version } });
