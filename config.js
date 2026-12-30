// 共有のための設定です。「設定手順.md」を見ながら、Firebaseの画面に出る値を貼り付けてください。
// 空のままでも動きますが、予定は「開いている端末のブラウザ」だけに保存され、共有されません。
// ここに書く値は公開されても問題ない種類のものです。メールアドレスやパスワードは書かないでください。
window.KAZOKU_CONFIG = {
  firebase: {
    apiKey: "",
    authDomain: "",
    projectId: "",
    storageBucket: "",
    messagingSenderId: "",
    appId: ""
  },

  // 画像の読み取りは、設定なしで端末の中だけで行います。false のままで使えます。
  // GoogleのAIに送って読み取る方法に変えるときだけ true にします（先に「設定手順.md」の5を読む）。
  readImages: false,
  aiModel: "gemini-3.8-flash",
  recaptchaKey: ""
};
