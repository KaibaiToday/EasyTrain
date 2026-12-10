import { mount } from 'svelte';
import App from './App.svelte';
import './styles/tokens.css';
import './styles/base.css';
import './styles/app.css';
import './styles/motion.css';
import './styles/mobile.css';

const target = document.getElementById('app');
if (!target) throw new Error('#app missing');

target.replaceChildren();
mount(App, { target });
