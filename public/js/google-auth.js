"use strict";
// One SDK and initializer for sign-in and account-deletion reauthentication.
// Tokens stay in memory and are sent only to the same-origin API.
window.MoaGoogle = (() => {
  let loading, initializedClient, receiver;
  function load() {
    if (window.google?.accounts?.id)
      return Promise.resolve(window.google.accounts.id);
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const finish = (error) => {
        clearTimeout(timer);
        script.onload = script.onerror = null;
        if (error) {
          script.remove();
          reject(error);
        } else resolve(window.google.accounts.id);
      };
      const timer = setTimeout(
        () => finish(new Error("Google SDK timeout")),
        12000,
      );
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.onload = () =>
        finish(
          window.google?.accounts?.id
            ? null
            : new Error("Google SDK unavailable"),
        );
      script.onerror = () => finish(new Error("Google SDK unavailable"));
      document.head.append(script);
    }).catch((error) => {
      loading = null;
      throw error;
    });
    return loading;
  }
  async function mount({
    container,
    status,
    retry,
    clientId,
    language,
    isCurrent,
    onCredential,
    messages,
  }) {
    const current = () => container.isConnected && isCurrent();
    let busy = false;
    const start = async () => {
      retry.hidden = true;
      status.textContent = messages.loading;
      try {
        const sdk = await load();
        if (!current()) return;
        if (initializedClient !== clientId) {
          sdk.initialize({
            client_id: clientId,
            auto_select: false,
            ux_mode: "popup",
            callback: (response) => receiver?.(response),
          });
          initializedClient = clientId;
        }
        receiver = async (response) => {
          if (!current() || busy || container.closest("[inert]")) return;
          if (!response?.credential) {
            status.textContent = messages.invalid;
            return;
          }
          busy = true;
          container.inert = true;
          status.textContent = messages.verifying;
          try {
            await onCredential(response.credential);
          } catch (error) {
            if (current())
              status.textContent = error.message || messages.invalid;
          } finally {
            busy = false;
            container.inert = false;
          }
        };
        let width;
        const resize = new ResizeObserver(() => {
          if (!current()) return resize.disconnect();
          const nextWidth = Math.min(
            400,
            Math.floor(container.getBoundingClientRect().width),
          );
          if (!nextWidth || nextWidth === width) return;
          width = nextWidth;
          container.replaceChildren();
          sdk.renderButton(container, {
            type: "standard",
            theme: "outline",
            size: "large",
            text: "continue_with",
            shape: "rectangular",
            locale: language,
            width,
          });
        });
        resize.observe(container);
        status.textContent = "";
      } catch {
        if (!current()) return;
        status.textContent = messages.unavailable;
        retry.hidden = false;
      }
    };
    retry.onclick = start;
    await start();
  }
  function clear() {
    receiver = null;
    window.google?.accounts?.id?.disableAutoSelect();
  }
  return Object.freeze({ mount, clear });
})();
