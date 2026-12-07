export default function AuthSplitLayout({ subtitle, children }) {
  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-light-surface">
      {/* Left Brand & Aquarium Visual Panel */}
      <section className="lg:col-span-6 relative bg-light-surface-container-lowest border-b lg:border-b-0 lg:border-r border-light-outline-variant p-8 lg:p-12 flex flex-col justify-between gap-8">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-md bg-aqua-soft flex items-center justify-center">
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M12 2.5C12 2.5 5.5 10.1 5.5 14.8C5.5 18.5 8.4 21.5 12 21.5C15.6 21.5 18.5 18.5 18.5 14.8C18.5 10.1 12 2.5 12 2.5Z"
                stroke="#159BC4"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M8.5 15.2C9.5 16.4 10.9 16.8 12.2 16.2C13.5 15.6 14.8 15.8 15.6 16.8"
                stroke="#16A995"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <span className="font-title text-title-lg text-light-on-surface">
            AquaSense
          </span>
        </div>

        <div className="rounded-lg overflow-hidden border border-light-outline-variant shadow-sm">
          <img
            src="/assets/aquarium-hero.svg"
            alt="Modern planted freshwater aquarium in bright daylight"
            className="w-full h-64 lg:h-96 object-cover"
          />
        </div>

        <div className="flex flex-col gap-2 max-w-md">
          <h1 className="font-headline text-headline-lg text-light-on-surface text-balance">
            A smarter way to care for your aquarium.
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant text-pretty">
            {subtitle}
          </p>
        </div>
      </section>

      {/* Right Auth Form Panel */}
      <main className="lg:col-span-6 flex items-center justify-center p-6 sm:p-10 lg:p-16 bg-light-surface">
        {children}
      </main>
    </div>
  );
}
