
import { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Home, Calendar, Newspaper, Brain, ExternalLink } from 'lucide-react';

interface PublicLayoutProps {
  children: ReactNode;
}

const SECOND_ROW_ROUTES = ['/discover', '/about'];

export function PublicLayout({ children }: PublicLayoutProps) {
  const location = useLocation();
  const showSecondRow = SECOND_ROW_ROUTES.some(r => location.pathname.startsWith(r));

  return (
    <div className="min-h-screen bg-[#0a0a14] text-[#f5f1e8] font-signature">
      {/* Skip Link for keyboard navigation - WCAG 2.4.1 */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100] focus:bg-liberation-gold-divine focus:text-black focus:px-4 focus:py-2 focus:rounded-lg focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* Section identity bar — comms is the hub, default to gold (Round 2 chrome) */}
      <div className="sticky top-0 z-40 h-1 bg-[#d4af37]" aria-hidden />

      {/* Header */}
      <header
        className="sticky top-1 z-40 bg-[#0a0a14] border-b border-liberation-gold-divine/30 shadow-lg backdrop-blur-sm"
        role="banner"
      >
        <div className="max-w-7xl mx-auto px-6 py-3">
          <div className="flex items-center justify-between">
            {/* Logo */}
            <a
              href="https://blkoutuk.com"
              className="flex items-center gap-3"
              aria-label="BLKOUT - Go to main platform"
            >
              {/* The BLKOUT. wordmark (DESIGN.md §5): cream Work Sans 900, gold full stop on the front door */}
              <span className="font-['Work_Sans'] font-black uppercase text-[#f5f1e8] text-2xl md:text-3xl leading-none tracking-[-0.04em]">
                BLKOUT<span className="text-[#d4af37]">.</span>
              </span>
            </a>

            {/* Desktop Navigation — Option C hybrid 5-button cross-app nav. Each button carries its own
                section-accent underline on hover (mirrors community-platform Round 2). comms-blkout is
                the hub — none of the 5 main sections is "current", so all five are hover-only. */}
            <nav className="hidden md:flex items-center gap-4" aria-label="Main navigation">
              <a
                href="https://blkoutuk.com"
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 text-base font-signature font-black uppercase tracking-tight transition-colors duration-200 border-b-2 border-transparent text-[#f5f1e8] hover:text-liberation-gold-divine hover:border-liberation-gold-divine/60 flex items-center gap-2"
              >
                <Home size={18} />
                Home
              </a>
              <a
                href="https://events.blkoutuk.com"
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 text-base font-signature font-black uppercase tracking-tight transition-colors duration-200 border-b-2 border-transparent text-[#f5f1e8] hover:text-liberation-events hover:border-liberation-events/60 flex items-center gap-2"
              >
                <Calendar size={18} />
                Events
              </a>
              <a
                href="https://news.blkoutuk.com"
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 text-base font-signature font-black uppercase tracking-tight transition-colors duration-200 border-b-2 border-transparent text-[#f5f1e8] hover:text-liberation-pride-purple-deep hover:border-liberation-pride-purple-deep/60 flex items-center gap-2"
              >
                <Newspaper size={18} />
                News
              </a>
              <a
                href="https://blkoutuk.com/intro"
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 text-base font-signature font-black uppercase tracking-tight transition-colors duration-200 border-b-2 border-transparent text-[#f5f1e8] hover:text-liberation-aivor hover:border-liberation-aivor/60 flex items-center gap-2"
              >
                <Brain size={18} />
                AIvor
              </a>
              <a
                href="https://voices.blkoutuk.com"
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 text-base font-signature font-black uppercase tracking-tight transition-colors duration-200 border-b-2 border-transparent text-[#f5f1e8] hover:text-liberation-pan-african-green hover:border-liberation-pan-african-green/60 flex items-center gap-2"
              >
                <ExternalLink size={18} />
                Voices
              </a>
            </nav>

            {/* Mobile - Platform link */}
            <a
              href="https://blkoutuk.com"
              className="md:hidden px-4 py-2 bg-[#d4af37] text-[#0a0a14] hover:bg-[#ffd700] text-sm font-semibold transition-colors"
            >
              Platform
            </a>
          </div>
        </div>

        {/* Second row — only on Discover and About pages. Per-button section accents
            (Discover/Community = gold, Shop = orange, Membership/About = red).
            Class strings are inline (not data-driven) so Tailwind's JIT picks up every variant. */}
        {showSecondRow && (
          <div className="border-t border-liberation-gold-divine/20 bg-[#0a0a14]/80">
            <div className="max-w-7xl mx-auto px-6 py-1.5">
              <nav className="hidden md:flex items-center gap-3 justify-end" aria-label="Secondary navigation">
                <Link
                  to="/discover"
                  className={`px-3 py-1 text-sm font-bold uppercase tracking-wider transition-colors duration-200 border-b-2 ${
                    location.pathname.startsWith('/discover')
                      ? 'text-liberation-gold-divine border-liberation-gold-divine'
                      : 'text-gray-400 border-transparent hover:text-liberation-gold-divine hover:border-liberation-gold-divine/60'
                  }`}
                >
                  Discover
                </Link>
                <a
                  href="https://blkouthub.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1 text-sm font-bold uppercase tracking-wider transition-colors duration-200 border-b-2 border-transparent text-gray-400 hover:text-liberation-gold-divine hover:border-liberation-gold-divine/60 flex items-center gap-1"
                >
                  Community
                  <ExternalLink size={12} className="opacity-50" />
                </a>
                <a
                  href="https://blkoutuk.com/shop"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1 text-sm font-bold uppercase tracking-wider transition-colors duration-200 border-b-2 border-transparent text-gray-400 hover:text-liberation-pride-orange hover:border-liberation-pride-orange/60 flex items-center gap-1"
                >
                  Shop
                  <ExternalLink size={12} className="opacity-50" />
                </a>
                <a
                  href="https://blkoutuk.com/membership"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1 text-sm font-bold uppercase tracking-wider transition-colors duration-200 border-b-2 border-transparent text-gray-400 hover:text-liberation-pan-african-red hover:border-liberation-pan-african-red/60 flex items-center gap-1"
                >
                  Membership
                  <ExternalLink size={12} className="opacity-50" />
                </a>
                <a
                  href="https://blkoutuk.com/about"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1 text-sm font-bold uppercase tracking-wider transition-colors duration-200 border-b-2 border-transparent text-gray-400 hover:text-liberation-pan-african-red hover:border-liberation-pan-african-red/60 flex items-center gap-1"
                >
                  About
                  <ExternalLink size={12} className="opacity-50" />
                </a>
              </nav>
            </div>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main id="main-content" role="main" aria-label="Main content" tabIndex={-1}>
        <div className="max-w-7xl mx-auto px-6 py-8">
          {children}
        </div>
      </main>

    </div>
  );
}
