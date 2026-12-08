// The clickable approval card, and the Copy buttons.
const demo = document.getElementById('demo');
const STATUS = { waiting: '1 waiting', approved: 'Approved', denied: 'Denied', undone: 'Undone' };

document.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  const state = button.dataset.set;
  if (state) {
    demo.dataset.state = state;
    document.getElementById('status').textContent = STATUS[state];
    // The pressed button is now hidden: keep keyboard users on the card.
    demo.querySelector(`.when-${state} button`).focus();
    return;
  }
  if (button.hasAttribute('data-copy')) {
    try {
      await navigator.clipboard.writeText(button.previousElementSibling.textContent);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Select it';
    }
    setTimeout(() => { button.textContent = 'Copy'; }, 1600);
  }
});
