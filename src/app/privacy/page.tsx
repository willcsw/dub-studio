import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy · Dub Studio",
};

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-12">
      <div className="mx-auto max-w-2xl space-y-8 rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
        <div>
          <h1 className="text-2xl font-semibold">Privacy Policy</h1>
          <p className="mt-1 text-sm text-slate-600">Last updated: December 2026</p>
        </div>

        <div className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold">Data We Collect</h2>
            <p className="mt-2 text-slate-700">
              When you use Dub Studio, we collect the following information:
            </p>
            <ul className="mt-2 list-inside list-disc space-y-1 text-slate-700">
              <li>Email address</li>
              <li>Name</li>
              <li>Uploaded audio files</li>
              <li>Transcripts generated from your audio</li>
              <li>Comments you post in the app</li>
            </ul>
          </div>

          <div>
            <h2 className="text-lg font-semibold">Purpose</h2>
            <p className="mt-2 text-slate-700">
              We collect this data solely to provide the Dub Studio service to you, including transcription, translation, and re-voicing of audio content.
            </p>
          </div>

          <div>
            <h2 className="text-lg font-semibold">Data Processors</h2>
            <p className="mt-2 text-slate-700">
              Your data is processed by the following third-party services:
            </p>
            <ul className="mt-2 list-inside list-disc space-y-1 text-slate-700">
              <li>Supabase (database storage)</li>
              <li>Vercel (hosting and deployment)</li>
              <li>ElevenLabs (voice synthesis)</li>
              <li>Anthropic (AI processing)</li>
              <li>DeepSeek (AI processing)</li>
              <li>Apify (data extraction)</li>
              <li>Resend (email delivery)</li>
              <li>TokenDock (translation)</li>
            </ul>
          </div>

          <div>
            <h2 className="text-lg font-semibold">Tracking and Advertising</h2>
            <p className="mt-2 text-slate-700">
              Dub Studio does not use tracking cookies or analytics. We do not display ads or sell your data to advertisers.
            </p>
          </div>

          <div>
            <h2 className="text-lg font-semibold">Delete Your Account</h2>
            <p className="mt-2 text-slate-700">
              You can delete your account in the app by going to Settings and selecting &quot;Delete account&quot;. When you delete your account:
            </p>
            <ul className="mt-2 list-inside list-disc space-y-1 text-slate-700">
              <li>Your name, email, and sign-in are permanently erased</li>
              <li>Your comments remain in the workspace and are shown as &quot;Former member&quot;</li>
              <li>Jobs and audio you created remain in the shared workspace</li>
            </ul>
            <p className="mt-4 text-slate-700">
              You can also request account deletion by emailing us at{" "}
              <a href="mailto:hello@tokendockhq.com" className="font-medium text-indigo-600 hover:underline">
                hello@tokendockhq.com
              </a>
              .
            </p>
          </div>

          <div>
            <h2 className="text-lg font-semibold">Contact Us</h2>
            <p className="mt-2 text-slate-700">
              If you have questions about this privacy policy, please contact us at{" "}
              <a href="mailto:hello@tokendockhq.com" className="font-medium text-indigo-600 hover:underline">
                hello@tokendockhq.com
              </a>
              .
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
