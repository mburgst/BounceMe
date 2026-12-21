<script lang="ts">
  let { open = $bindable(false) }: { open?: boolean } = $props();
</script>

<details id="guide" class="guide" bind:open>
  <summary>
    <span><span class="guide-icon" aria-hidden="true">i</span> Calculation &amp; export guide</span><span
      class="summary-arrow"
      aria-hidden="true"
    >
      ⌄
    </span>
  </summary>
  <div class="guide-content">
    <div>
      <h3>Patterns, phase, and amplitude</h3>
      <p>
        One cycle covers a complete pattern period: x runs from 0 up to, but not including, 180. A phase shift of
        180 returns to the start. At 0 cycles the phase stays constant. Amplitude changes linearly from its start
        value to its end value; a single sample uses the start value. At 0% amplitude, the waveform and its noise
        are muted at that sample. The output position still follows the pattern's natural zero.
      </p>
    </div>
    <div>
      <h3>Value range and mixing</h3>
      <p>
        Both patterns use the same table length and absolute value range. Equal bounds produce a constant table.
        Enable Mixer below the two pattern previews or check “Mix A + B” in Table. Adjust each input's level around
        the midpoint of the output range. Average blends both equally. Crossfade moves from A to B. Add and
        Subtract clip at the bounds. Multiply uses signed amplitudes scaled to ±1. Minimum and Maximum keep the
        lower or higher sample. With mixing off, the selected pattern supplies the output.
      </p>
      <p>
        Try Full sine with one cycle in A and two in B. The initial Low sine and High sine nearly cancel each other
        at equal levels. Enter numbers with a decimal point and no thousands separators.
      </p>
    </div>
    <div>
      <h3>Reproducible noise &amp; delta</h3>
      <p>
        Identical settings and seeds produce identical values. Changing the export format does not change the
        noise. A different seed takes effect when noise is enabled and its amount is greater than 0%. In delta
        mode, the first value stays absolute; each subsequent value is the difference from its predecessor. Their
        running sum reconstructs the original table.
      </p>
    </div>
    <div>
      <h3>Complete export</h3>
      <p>
        “Automatic” chooses a suitable element type from all values. Explicit types that are too small are
        rejected. The source preview shows at most 8,192 values; copy and download always include the entire table.
        Binary files use little-endian byte order and are downloaded as files. Every plot accounts for all samples,
        including the minimum and maximum per pixel bucket for large tables.
      </p>
    </div>
  </div>
</details>
