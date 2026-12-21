import { createContext } from 'svelte';
import type { WatchTogether } from '$lib/social/together.svelte';

export const [getTogether, setTogether] = createContext<WatchTogether>();
