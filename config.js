// Online features (Discord sign-in and the daily leaderboard) switch on when both values below are filled in.
// Both are safe to publish: the public key can only do what the database's row-level security rules allow.
// Leave them empty and the game runs fully offline. Setup steps: SETUP.md.
// Never put the secret key (sb_secret_...) here: it belongs in GitHub Actions secrets only.
window.NFZ_CONFIG = {
  supabaseUrl: "",       // Supabase: the Project URL, e.g. "https://abcdefghijklmnop.supabase.co" (same project as Supply Line)
  supabaseAnonKey: "",   // Supabase: Project Settings > API Keys > the publishable key (sb_publishable_...) or the older anon key
  providers: ["custom:discord"] // Discord set up to share only an account ID (SETUP.md). Plain "discord" would also share emails.
};
