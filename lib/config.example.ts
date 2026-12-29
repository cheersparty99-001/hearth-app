// The build hook copies this template without embedding any values on disk.
const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error("Missing public Supabase configuration.");
}

export const config = { supabaseUrl, supabaseAnonKey };
