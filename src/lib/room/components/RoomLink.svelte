<script lang="ts">
  import { onDestroy } from 'svelte';
  import { callBackend } from '$lib/backend/invoke';
  import { Button } from '$lib/ui/button';
  import { Input } from '$lib/ui/input';
  import { Label } from '$lib/ui/label';
  import { Spinner } from '$lib/ui/spinner';
  import { errorMessage } from '$lib/shared/errors';
  import { getTogether } from '$lib/social/context';
  import { linkMedia } from '$lib/torrent/media';

  const together = getTogether();
  let link = $state('');
  let opening = $state(false);
  let error = $state('');
  let shown = true;

  onDestroy(() => { shown = false; });

  function fail(message: string): void {
    if (shown) error = message;
    else together.social.notify(message, true);
  }

  function play(media: ReturnType<typeof linkMedia>): void {
    if (together.playLink(media)) link = '';
    else fail('The link could not be started. Try again when nothing is playing.');
  }

  async function open(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (opening) return;
    const room = together.room.generation;
    opening = true;
    error = '';
    try {
      const media = linkMedia(await callBackend('torrent_link', { link: link.trim() }));
      if (together.room.generation === room) play(media);
    } catch (reason) {
      if (together.room.generation === room) fail(errorMessage(reason));
    } finally {
      opening = false;
    }
  }
</script>

<form class="flex flex-col gap-1.5" onsubmit={open}>
  <Label for="room-link">Play a torrent link</Label>
  <div class="flex gap-2">
    <Input id="room-link" bind:value={link} placeholder="magnet:?… or https://….torrent" autocomplete="off" spellcheck={false}
      aria-invalid={Boolean(error)} aria-describedby={error ? 'room-link-error room-link-hint' : 'room-link-hint'} />
    <Button type="submit" variant="ghost" class="gap-2" disabled={!link.trim() || opening}>
      {#if opening}<Spinner class="size-4" />{/if}Play
    </Button>
  </div>
  {#if error}<p id="room-link-error" role="alert" class="text-xs text-chart-5">{error}</p>{/if}
  <p id="room-link-hint" class="text-xs leading-relaxed text-(--text)/50">Everyone in the room downloads it. A torrent with several videos plays the largest one.</p>
</form>
