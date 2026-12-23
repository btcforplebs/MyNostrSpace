import { Suspense } from 'react';
import { lazyRoute as lazy } from './lib/routeChunks';
import { matchPath } from 'react-router-dom';
import { Routes, Route } from 'react-router-dom';
import { useNostr } from './context/NostrContext';
import { HelmetProvider } from 'react-helmet-async';
import { LightboxProvider } from './context/LightboxContext';
import { Lightbox } from './components/Shared/Lightbox';
const NotFound = lazy(() =>
  import('./components/Shared/NotFound').then((m) => ({ default: m.NotFound }))
);
const ProfilePage = lazy(() => import('./components/Profile/ProfilePage'));
const LayoutEditor = lazy(() =>
  import('./components/Customization/LayoutEditor').then((m) => ({ default: m.LayoutEditor }))
);
const EditProfilePage = lazy(() => import('./components/Profile/EditProfilePage'));
const FriendsPage = lazy(() => import('./components/Friends/FriendsPage'));
const SearchPage = lazy(() =>
  import('./components/Search/SearchPage').then((m) => ({ default: m.SearchPage }))
);
const BrowsePage = lazy(() =>
  import('./components/Browse/BrowsePage').then((m) => ({ default: m.BrowsePage }))
);
const LandingPage = lazy(() =>
  import('./components/Landing/LandingPage').then((m) => ({ default: m.LandingPage }))
);
const HomePage = lazy(() => import('./components/Home/HomePage'));
const SettingsPage = lazy(() =>
  import('./components/Settings/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const ThreadPage = lazy(() =>
  import('./components/Thread/ThreadPage').then((m) => ({ default: m.ThreadPage }))
);
const BlogPage = lazy(() =>
  import('./components/Blog/BlogPage').then((m) => ({ default: m.BlogPage }))
);
const LiveStreamPage = lazy(() =>
  import('./components/Live/LiveStreamPage').then((m) => ({ default: m.LiveStreamPage }))
);
const LivestreamsPage = lazy(() =>
  import('./components/Live/LivestreamsPage').then((m) => ({ default: m.LivestreamsPage }))
);
const SongPage = lazy(() =>
  import('./components/Music/SongPage').then((m) => ({ default: m.SongPage }))
);
const PublishSongPage = lazy(() =>
  import('./components/Music/PublishSongPage').then((m) => ({ default: m.PublishSongPage }))
);
const MusicPage = lazy(() =>
  import('./components/Music/MusicPage').then((m) => ({ default: m.MusicPage }))
);
const ArtistPage = lazy(() =>
  import('./components/Music/ArtistPage').then((m) => ({ default: m.ArtistPage }))
);
const TrackPage = lazy(() =>
  import('./components/Music/TrackPage').then((m) => ({ default: m.TrackPage }))
);
const FilmPage = lazy(() =>
  import('./components/Film/FilmPage').then((m) => ({ default: m.FilmPage }))
);
const BlogsPage = lazy(() =>
  import('./components/Blog/BlogsPage').then((m) => ({ default: m.BlogsPage }))
);
const VideosPage = lazy(() =>
  import('./components/Video/VideosPage').then((m) => ({ default: m.VideosPage }))
);
const PhotosPage = lazy(() =>
  import('./components/Photos/PhotosPage').then((m) => ({ default: m.PhotosPage }))
);
const MarketplacePage = lazy(() =>
  import('./components/Marketplace/MarketplacePage').then((m) => ({ default: m.MarketplacePage }))
);
const CalendarPage = lazy(() =>
  import('./components/Calendar/CalendarPage').then((m) => ({ default: m.CalendarPage }))
);
const RecipesPage = lazy(() =>
  import('./components/Recipe/RecipesPage').then((m) => ({ default: m.RecipesPage }))
);
const RelaysPage = lazy(() =>
  import('./components/Relays/RelaysPage').then((m) => ({ default: m.RelaysPage }))
);

// HEAD Imports
const BadgesPage = lazy(() =>
  import('./components/Badges/BadgesPage').then((m) => ({ default: m.BadgesPage }))
);
const MessagesPage = lazy(() =>
  import('./components/Messages/MessagesPage').then((m) => ({ default: m.MessagesPage }))
);
const ConversationPage = lazy(() =>
  import('./components/Messages/ConversationPage').then((m) => ({ default: m.ConversationPage }))
);
import { NotificationProvider } from './context/NotificationContext';

// feature/rooms Imports
const RoomsPage = lazy(() =>
  import('./components/Rooms/RoomsPage').then((m) => ({ default: m.RoomsPage }))
);
const RoomPage = lazy(() =>
  import('./components/Rooms/RoomPage').then((m) => ({ default: m.RoomPage }))
);
const RoomAppPlayer = lazy(() =>
  import('./components/Rooms/RoomAppPlayer').then((m) => ({ default: m.RoomAppPlayer }))
);
const GamesPage = lazy(() =>
  import('./components/Games/GamesPage').then((m) => ({ default: m.GamesPage }))
);
const GamePlayerPage = lazy(() =>
  import('./components/Games/GamePlayerPage').then((m) => ({ default: m.GamePlayerPage }))
);

import { ErrorBoundary } from './components/Shared/ErrorBoundary';

// Path -> route chunk, for loading the first route's chunk before React renders (main.tsx, lib/routeChunks.ts).
// Must list the same paths as the <Routes> below.
const ROUTE_CHUNKS: [string, { preload: () => Promise<unknown> }][] = [
  ['/p/:pubkey', ProfilePage],
  ['/p/:pubkey/friends', FriendsPage],
  ['/search', SearchPage],
  ['/browse', BrowsePage],
  ['/edit-layout', LayoutEditor],
  ['/edit-profile', EditProfilePage],
  ['/settings', SettingsPage],
  ['/thread/:eventId', ThreadPage],
  ['/blog/:pubkey/:identifier', BlogPage],
  ['/live/:pubkey/:identifier', LiveStreamPage],
  ['/livestreams', LivestreamsPage],
  ['/blogs', BlogsPage],
  ['/videos', VideosPage],
  ['/photos', PhotosPage],
  ['/marketplace', MarketplacePage],
  ['/music', MusicPage],
  ['/music/artist/:artistId', ArtistPage],
  ['/music/track/:trackId', TrackPage],
  ['/film', FilmPage],
  ['/calendar', CalendarPage],
  ['/recipes', RecipesPage],
  ['/relays', RelaysPage],
  ['/badges', BadgesPage],
  ['/messages', MessagesPage],
  ['/messages/:pubkey', ConversationPage],
  ['/rooms', RoomsPage],
  ['/rooms/app/:appId', RoomAppPlayer],
  ['/room/:pubkey/:identifier', RoomPage],
  ['/games', GamesPage],
  ['/game/:gameId', GamePlayerPage],
];

/** Loads the chunk of the route at `pathname` (`/`: Home when signed in, else Landing). Never rejects. */
// eslint-disable-next-line react-refresh/only-export-components
export function preloadRoute(pathname: string, signedIn: boolean): Promise<unknown> {
  const page =
    pathname === '/'
      ? signedIn
        ? HomePage
        : LandingPage
      : ROUTE_CHUNKS.find(([path]) => matchPath(path, pathname))?.[1];
  return page ? page.preload().catch(() => {}) : Promise.resolve();
}

function App() {
  const { user } = useNostr();

  // Let skeleton loaders handle loading states - no blocking screen
  return (
    <HelmetProvider>
      <NotificationProvider>
        <LightboxProvider>
          <div className="app-container">
            <ErrorBoundary>
              <Suspense
                fallback={
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'center',
                      alignItems: 'center',
                      minHeight: '60vh',
                      color: '#666',
                      fontSize: '0.9rem',
                    }}
                  >
                    Loading…
                  </div>
                }
              >
                <Routes>
                  <Route
                    path="/"
                    element={
                      user ? (
                        // Keyed by account: a different account (the extension switched) gets a fresh Home, never
                        // the previous account's feed state or snapshot.
                        <HomePage key={user.pubkey} />
                      ) : (
                        // Show landing page even while connecting in background
                        <LandingPage />
                      )
                    }
                  />
                  <Route path="/p/:pubkey" element={<ProfilePage />} />
                  <Route path="/p/:pubkey/friends" element={<FriendsPage />} />
                  <Route path="/search" element={<SearchPage />} />
                  <Route path="/browse" element={<BrowsePage />} />
                  <Route path="/edit-layout" element={<LayoutEditor />} />
                  <Route path="/edit-profile" element={<EditProfilePage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="/thread/:eventId" element={<ThreadPage />} />
                  <Route path="/blog/:pubkey/:identifier" element={<BlogPage />} />
                  <Route path="/live/:pubkey/:identifier" element={<LiveStreamPage />} />
                  <Route path="/livestreams" element={<LivestreamsPage />} />
                  <Route path="/blogs" element={<BlogsPage />} />
                  <Route path="/videos" element={<VideosPage />} />
                  <Route path="/photos" element={<PhotosPage />} />
                  <Route path="/marketplace" element={<MarketplacePage />} />
                  <Route path="/music" element={<MusicPage />} />
                  <Route path="/music/artist/:artistId" element={<ArtistPage />} />
                  <Route path="/music/track/:trackId" element={<TrackPage />} />
                  <Route path="/music/song/:naddr" element={<SongPage />} />
                  <Route path="/music/publish" element={<PublishSongPage />} />
                  <Route path="/film" element={<FilmPage />} />
                  <Route path="/calendar" element={<CalendarPage />} />
                  <Route path="/recipes" element={<RecipesPage />} />
                  <Route path="/relays" element={<RelaysPage />} />

                  {/* HEAD Routes */}
                  <Route path="/badges" element={<BadgesPage />} />
                  <Route path="/messages" element={<MessagesPage />} />
                  <Route path="/messages/:pubkey" element={<ConversationPage />} />

                  {/* feature/rooms Routes */}
                  <Route path="/rooms" element={<RoomsPage />} />
                  <Route path="/rooms/app/:appId" element={<RoomAppPlayer />} />
                  <Route path="/room/:pubkey/:identifier" element={<RoomPage />} />
                  <Route path="/games" element={<GamesPage />} />
                  <Route path="/game/:gameId" element={<GamePlayerPage />} />
                  <Route
                    path="*"
                    element={
                      <NotFound
                        title="Page Not Found"
                        text="There is nothing at this address. The link may be old or mistyped."
                      />
                    }
                  />
                </Routes>
              </Suspense>
            </ErrorBoundary>
          </div>
          <Lightbox />
        </LightboxProvider>
      </NotificationProvider>
    </HelmetProvider>
  );
}

export default App;
