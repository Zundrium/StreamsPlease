import { mount } from 'svelte';
import '../../src/app.css';
import TvPage from '../../src/lib/pages/television/TvPage.svelte';

mount(TvPage, { target: document.body, props: { onExit() {} } });
