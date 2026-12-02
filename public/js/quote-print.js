/* Print button for the public quotation page (CSP-safe, external script). */
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-print-quote]');
  if (!button) return;
  event.preventDefault();
  window.print();
});
