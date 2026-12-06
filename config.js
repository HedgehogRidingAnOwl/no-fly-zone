// Online features (Discord sign-in and the daily leaderboard) switch on when both values below are filled in.
// Both are safe to publish: the public key can only do what the database's row-level security rules allow.
// Leave them empty and the game runs fully offline. Setup steps: SETUP.md.
// Never put the secret key (sb_secret_...) here: it belongs in GitHub Actions secrets only.
window.NFZ_CONFIG = {
  supabaseUrl: "https://knohrephkcrbxaxicrqi.supabase.co",       // Supabase: Project Settings > API (or Data API) > Project URL, e.g. "https://abcdefghijklmnop.supabase.co"
  supabaseAnonKey: "sb_publishable_2HcYdQxH4l9VOqWQ-da-yQ_i9eIcuhM",   // Supabase: Project Settings > API Keys > the "anon public" key (newer projects call it the "publishable" key, sb_publishable_...)
  providers: ["custom:discord"], // sign-in buttons. "custom:discord" is Discord set up to share only an account ID (SETUP.md step 3).
                                 // "discord", "github" and "google" are Supabase's built-in providers, which also share the player's email.
};
