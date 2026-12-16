// Runs before first paint. Kept external because the CSP forbids inline scripts.
(function () {
	var t = null;
	try {
		t = localStorage.getItem('tema');
	} catch (e) {}
	if (t !== 'light' && t !== 'dark') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
	document.documentElement.dataset.theme = t;
})();
