// electron-builder "sign" hook that signs nothing. JARVIS is distributed unsigned (no code-signing certificate), and on this machine
// electron-builder's own signtool step fails to spawn. To ship signed builds later, delete `signtoolOptions.sign` from
// electron-builder.yml and set WIN_CSC_LINK / WIN_CSC_KEY_PASSWORD (or use Azure Trusted Signing) instead.
// Windows SmartScreen will show "Windows protected your PC" for an unsigned installer: More info -> Run anyway.
exports.default = async function noSign() {}
