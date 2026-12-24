export function initSectorSlideshow() {
  const container = document.getElementById('sector-slideshow');
  const slides = Array.from(document.querySelectorAll('.sector-slide'));
  const dots = Array.from(document.querySelectorAll('.slideshow-dot'));
  const prevBtn = document.getElementById('slide-prev-btn');
  const nextBtn = document.getElementById('slide-next-btn');
  if (!container || !slides.length) return;

  let index = 0;
  let timer = null;

  function goTo(i) {
    index = (i + slides.length) % slides.length;
    slides.forEach((s, idx) => s.classList.toggle('is-active', idx === index));
    dots.forEach((d, idx) => d.classList.toggle('is-active', idx === index));
  }

  function startAuto() {
    stopAuto();
    timer = setInterval(() => goTo(index + 1), 4000);
  }

  function stopAuto() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  prevBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    goTo(index - 1);
    startAuto();
  });

  nextBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    goTo(index + 1);
    startAuto();
  });

  dots.forEach((dot) => {
    dot.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      goTo(Number(dot.dataset.slideTo));
      startAuto();
    });
  });

  container.addEventListener('mouseenter', stopAuto);
  container.addEventListener('mouseleave', startAuto);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopAuto();
    else startAuto();
  });

  startAuto();
}
