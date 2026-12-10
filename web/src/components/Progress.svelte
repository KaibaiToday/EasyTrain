<script lang="ts">
  import { progress } from '../lib/progress.svelte';
</script>

<div
  id="progress"
  class:active={progress.active && !progress.done}
  class:done={progress.done}
  aria-hidden="true"
></div>
