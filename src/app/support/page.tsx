import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Support · Dub Studio",
};

export default function SupportPage() {
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-12">
      <div className="mx-auto max-w-2xl space-y-8 rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
        <div>
          <h1 className="text-2xl font-semibold">Support</h1>
          <p className="mt-1 text-sm text-slate-600">Get help with Dub Studio</p>
        </div>

        <div className="space-y-6">
          <div>
            <h2 className="text-lg font-semibold">Get in Touch</h2>
            <p className="mt-2 text-slate-700">
              If you have questions, feedback, or need assistance with Dub Studio, please reach out to us at:
            </p>
            <p className="mt-4">
              <a href="mailto:hello@tokendockhq.com" className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">
                Email Support
              </a>
            </p>
            <p className="mt-2 text-sm text-slate-600">
              <span className="font-mono">hello@tokendockhq.com</span>
            </p>
          </div>

          <hr className="border-slate-200" />

          <div>
            <h2 className="text-lg font-semibold">Delete Your Account</h2>
            <p className="mt-2 text-slate-700">
              You can delete your account directly in the Dub Studio app:
            </p>
            <ol className="mt-3 list-inside list-decimal space-y-2 text-slate-700">
              <li>Open the Dub Studio app</li>
              <li>Go to Settings</li>
              <li>Select &quot;Delete account&quot;</li>
            </ol>
            <p className="mt-4 text-slate-700">
              When you delete your account, your name, email, and sign-in are permanently erased. Your comments will remain in the workspace and will be shown as &quot;Former member&quot;. Jobs and audio you created will also remain in the shared workspace.
            </p>
            <p className="mt-4 text-slate-700">
              Alternatively, you can request account deletion by emailing us at{" "}
              <a href="mailto:hello@tokendockhq.com" className="font-medium text-indigo-600 hover:underline">
                hello@tokendockhq.com
              </a>
              .
            </p>
          </div>

          <div>
            <h2 className="text-lg font-semibold">Common Questions</h2>
            <div className="mt-4 space-y-4">
              <div>
                <h3 className="font-medium">Will my audio be preserved after deletion?</h3>
                <p className="mt-1 text-sm text-slate-700">
                  Yes, audio and jobs you created will remain in the shared workspace even after you delete your account.
                </p>
              </div>
              <div>
                <h3 className="font-medium">Will my comments be preserved after deletion?</h3>
                <p className="mt-1 text-sm text-slate-700">
                  Yes, your comments will remain but will be attributed to &quot;Former member&quot; instead of your name.
                </p>
              </div>
              <div>
                <h3 className="font-medium">How long does account deletion take?</h3>
                <p className="mt-1 text-sm text-slate-700">
                  Your account is deleted immediately when you confirm the deletion in the app settings.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
