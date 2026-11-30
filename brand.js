import {mountPlanet} from './brand-planet.js';

const brand = document.body;
if (brand.classList.contains('upaiva-brand')) {
  const gsap = globalThis.gsap;
  brand.dataset.brandView = location.hash ? 'detail' : 'home';
  const heroes = [...brand.querySelectorAll('[data-brand-hero]')];
  for (const stage of heroes) {
    stage.parentElement.classList.add('upaiva-hero');
    mountPlanet(stage, gsap);
  }

  if (gsap) {
    const media = gsap.matchMedia();
    media.add('(prefers-reduced-motion: no-preference)', () => {
      const entrance = gsap.timeline({defaults: {ease: 'expo.out'}});
      const navigation = brand.querySelector('.topbar .brand, .popup > .brand');
      const copy = [...brand.querySelectorAll('.upaiva-hero > h1, .upaiva-hero > p, .upaiva-hero > .indicator')];
      if (navigation) {
        entrance.fromTo(navigation, {y: -8, opacity: 0}, {
          y: 0, opacity: 1, duration: 0.64, clearProps: 'transform,opacity'
        }, 0);
      }
      if (heroes.length) {
        entrance.fromTo(heroes, {scale: 0.74, opacity: 0.16}, {
          scale: 1, opacity: 1, duration: 1.7, clearProps: 'transform,opacity'
        }, 0);
      }
      if (copy.length) {
        entrance.fromTo(copy, {y: 13, opacity: 0}, {
          y: 0, opacity: 1, duration: 0.82, stagger: 0.065, clearProps: 'transform,opacity'
        }, 0.14);
      }
      const press = event => {
        const button = event.target.closest('.primary, .secondary, .jump');
        if (!button || button.disabled) return;
        gsap.fromTo(button, {scale: 0.975}, {
          scale: 1, duration: 0.5, ease: 'power3.out', overwrite: 'auto', clearProps: 'transform'
        });
      };
      brand.addEventListener('pointerdown', press);
      return () => brand.removeEventListener('pointerdown', press);
    });
  }
}
