/* global document */

const markChoice = document.querySelector('#mark-choice');
const previews = document.querySelectorAll(
  '#pairing-proofs .lockup, #masthead-proofs .lockup',
);

function updatePairing() {
  const markLabel = markChoice.selectedOptions[0].textContent.trim();

  for (const preview of previews) {
    preview
      .querySelector('use.mark')
      .setAttribute('href', '#' + markChoice.value);
    preview.setAttribute(
      'aria-label',
      `Downlink, ${markLabel} with standard Vector`,
    );
  }
}

markChoice.addEventListener('change', updatePairing);
updatePairing();
