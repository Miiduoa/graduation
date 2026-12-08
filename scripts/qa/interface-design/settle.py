async def settle_entrance_motion(page, timeout_ms=2000):
    """Wait for finite entrance transitions and animations to finish.

    Interface v2 opens menus and dialogs with @starting-style, scale(0.96)
    plus a fade (spec 動態「選單與對話框」). Target size and overflow are
    properties of the settled control, so geometry is measured afterwards.
    Measurements still use getBoundingClientRect, so a resting transform
    still counts; infinite animations (skeleton pulses, spinners) are not
    awaited. Returns what was awaited, for the report.
    """
    return await page.evaluate('''async timeout => {
      const settling = document.getAnimations().filter(animation =>
        animation.playState === 'running' &&
        Number.isFinite(animation.effect?.getComputedTiming().endTime));
      await Promise.race([
        Promise.allSettled(settling.map(animation => animation.finished)),
        new Promise(resolve => setTimeout(resolve, timeout)),
      ]);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return settling.map(animation =>
        animation.transitionProperty || animation.animationName || animation.constructor.name);
    }''', timeout_ms)
