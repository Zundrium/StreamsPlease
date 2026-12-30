<script lang="ts">
  import { Button } from '$lib/ui/button';
  import { Input } from '$lib/ui/input';
  import { Label } from '$lib/ui/label';
  import { MAX_INVITE_LENGTH } from '$lib/room/protocol';
  import { getTogether } from '$lib/social/context';

  const id = $props.id();
  const together = getTogether();
  const { social } = together;
  let invite = $state('');

  function join(event: SubmitEvent): void {
    event.preventDefault();
    void together.join(invite);
  }
</script>

<form class="flex flex-col gap-2" onsubmit={join}>
  <Label for="{id}-invite">Join with a code</Label>
  <div class="flex gap-2">
    <Input id="{id}-invite" class="bg-(--text)/10" bind:value={invite} maxlength={MAX_INVITE_LENGTH} placeholder="sproom2:…" autocomplete="off" spellcheck={false} aria-describedby="{id}-notice" />
    <Button type="submit" disabled={!invite.trim() || social.connecting}>Join</Button>
  </div>
  <p id="{id}-notice" class="text-xs leading-relaxed text-(--text)/65">
    The host chooses what plays and can see your IP address. Episodes download and seed over BitTorrent. People in the room see you as {social.name}.
  </p>
</form>
