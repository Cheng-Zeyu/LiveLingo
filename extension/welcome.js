const finish = async engine => {
  await (chrome.storage.sync || chrome.storage.local).set({ consent: true, engine });
  document.getElementById('done').style.display = 'block';
};
document.getElementById('google').onclick = () => finish('google');
document.getElementById('builtin').onclick = () => finish('builtin');
document.getElementById('privacy').href = chrome.runtime.getManifest().homepage_url + '/blob/main/PRIVACY.md';

if (!chrome.offscreen) {   // Safari: there is no on-device web translator to offer
  document.getElementById('builtin').remove();
  document.getElementById('ondevice').remove();
}
