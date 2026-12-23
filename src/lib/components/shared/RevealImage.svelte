<script lang="ts">
  import type { HTMLImgAttributes } from 'svelte/elements';

  type Props = Omit<HTMLImgAttributes, 'src' | 'alt' | 'class' | 'onload' | 'onerror'> & {
    src: string;
    fallbackSrc?: string;
    alt?: string;
    class?: string;
    reveal?: boolean;
  };

  let {
    src: primarySrc,
    fallbackSrc,
    alt = '',
    class: className = '',
    decoding = 'async',
    reveal = true,
    ...attributes
  }: Props = $props();

  let loadedSrc = $state('');
  let failedSrc = $state('');
  let failedPrimary = $state('');
  let src = $derived(failedPrimary === primarySrc && fallbackSrc ? fallbackSrc : primarySrc);
  let loaded = $derived(Boolean(src) && loadedSrc === src);
  let ready = $derived(reveal && loaded);
  let failed = $derived(Boolean(src) && failedSrc === src);

  async function handleLoad(event: Event) {
    const image = event.currentTarget as HTMLImageElement;
    if (!image.isConnected) return;
    const expectedSrc = src;

    try {
      await image.decode();
    } catch {
      // Some webviews reject decode() after a successful load.
    }

    if (image.isConnected && src === expectedSrc && image.naturalWidth > 0) {
      loadedSrc = expectedSrc;
      failedSrc = '';
    }
  }

  function handleError(event: Event) {
    if (!(event.currentTarget as HTMLImageElement).isConnected) return;
    failedSrc = src;
    loadedSrc = '';
    if (src === primarySrc) failedPrimary = primarySrc;
  }
</script>

<img
  {...attributes}
  {src}
  {alt}
  {decoding}
  class={`reveal-image ${className}`}
  data-image-state={ready ? 'ready' : failed ? 'error' : loaded ? 'waiting' : 'loading'}
  onload={handleLoad}
  onerror={handleError}
/>
