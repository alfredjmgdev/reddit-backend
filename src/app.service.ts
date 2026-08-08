import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RedditLog } from './logs/reddit-log.entity';

@Injectable()
export class AppService {
  private accessToken: string | null = null;
  private tokenExpiresAt: number = 0;

  constructor(
    @InjectRepository(RedditLog)
    private readonly redditLogRepo: Repository<RedditLog>,
  ) {}

  getHealth() {
    return { status: 'ok', service: 'reddit-backend', timestamp: new Date() };
  }

  async getLogs() {
    return this.redditLogRepo.find({ order: { createdAt: 'DESC' }, take: 100 });
  }

  async createLog(data: any) {
    const log = this.redditLogRepo.create({
      workflowId: data.workflow_id || data.workflowId,
      nodeName: data.node_name || data.nodeName,
      eventType: data.event_type || data.eventType,
      subreddit: data.subreddit || data.query || data.hashtag,
      status: data.status || 'SUCCESS',
      details: data.details || data,
    });
    return this.redditLogRepo.save(log);
  }

  private async getOAuthToken(): Promise<string | null> {
    const clientId = process.env.REDDIT_CLIENT_ID;
    const clientSecret = process.env.REDDIT_CLIENT_SECRET;
    const userAgent = process.env.REDDIT_USER_AGENT || 'web:com.alfred.social:v1.0.0 (by /u/alfredjmgdev)';

    if (!clientId || !clientSecret) {
      return null;
    }

    if (this.accessToken && Date.now() < this.tokenExpiresAt - 60000) {
      return this.accessToken;
    }

    try {
      const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
      const body = new URLSearchParams({ grant_type: 'client_credentials' });

      const res = await fetch('https://www.reddit.com/api/v1/access_token', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${credentials}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': userAgent,
        },
        body: body.toString(),
        signal: AbortSignal.timeout(5000),
      });

      if (res.ok) {
        const data = await res.json();
        if (data.access_token) {
          this.accessToken = data.access_token;
          this.tokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000;
          return this.accessToken;
        }
      }
    } catch (err: any) {
      console.error('Error fetching Reddit OAuth token:', err.message);
    }
    return null;
  }

  async getHotPosts(subreddit: string = 'popular', query?: string, lang?: string) {
    const cleanSubreddit = subreddit.replace(/^r\//, '');
    const token = await this.getOAuthToken();
    const userAgent = process.env.REDDIT_USER_AGENT || 'web:com.alfred.social:v1.0.0 (by /u/alfredjmgdev)';

    let posts = await this.fetchRedditPosts(cleanSubreddit, query, lang, token, userAgent);

    // If OAuth token failed or returned 0 items, retry cleanly via public endpoint / RSS
    if (posts.length === 0 && token) {
      posts = await this.fetchRedditPosts(cleanSubreddit, query, lang, null, userAgent);
    }

    if (posts.length > 0) {
      await this.createLog({
        event_type: 'FETCH_HOT_POSTS',
        subreddit: cleanSubreddit,
        status: 'SUCCESS',
        details: { count: posts.length, lang: lang || 'all', source: token ? 'REDDIT_OAUTH2_API' : 'REDDIT_PUBLIC_API' },
      });
      return posts;
    }

    // Fallback mock data if both JSON and RSS fail
    const fallbackPosts = [
      {
        id: 'rd-demo-1',
        title: query ? `Top discussion about ${query}` : `Trending posts in r/${cleanSubreddit}`,
        subreddit: `r/${cleanSubreddit}`,
        author: 'tech_enthusiast',
        url: `https://www.reddit.com/r/${cleanSubreddit}`,
        platform: 'reddit',
        score: 4320,
        numComments: 890,
        num_comments: 890,
        created_utc: Math.floor(Date.now() / 1000),
        thumbnail: null,
        publishedAt: new Date().toISOString(),
      },
    ];

    await this.createLog({
      event_type: 'FETCH_HOT_POSTS',
      subreddit: cleanSubreddit,
      status: 'FALLBACK',
      details: { count: fallbackPosts.length, lang: lang || 'all', source: 'MOCK_FALLBACK' },
    });

    return fallbackPosts;
  }

  private async fetchRedditPosts(cleanSubreddit: string, query?: string, lang?: string, token?: string | null, userAgent?: string): Promise<any[]> {
    const headers: Record<string, string> = {
      'User-Agent': userAgent || 'web:com.alfred.social:v1.0.0 (by /u/alfredjmgdev)',
      'Accept': 'application/json, text/xml, application/xml, */*',
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const isGlobal = !cleanSubreddit || cleanSubreddit === 'popular' || cleanSubreddit === 'all';
    const baseUrl = token ? 'https://oauth.reddit.com' : 'https://www.reddit.com';

    // Construct final search query incorporating language code ONLY if explicitly provided
    const langFilter = (lang && lang.trim() !== '' && lang !== 'all') ? `lang:${lang.trim()}` : '';
    const finalQuery = [query?.trim(), langFilter].filter(Boolean).join(' ');

    // 1. Try standard JSON Endpoint
    let jsonUrl: string;
    if (finalQuery) {
      jsonUrl = isGlobal
        ? `${baseUrl}/search.json?q=${encodeURIComponent(finalQuery)}&sort=new&limit=100`
        : `${baseUrl}/r/${encodeURIComponent(cleanSubreddit)}/search.json?q=${encodeURIComponent(finalQuery)}&sort=new&limit=100`;
    } else {
      jsonUrl = `${baseUrl}/r/${encodeURIComponent(cleanSubreddit || 'popular')}/hot.json?limit=100`;
    }

    try {
      const res = await fetch(jsonUrl, { headers, signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const json = await res.json();
        const children = json.data?.children || [];
        if (children.length > 0) {
          return children.map((child: any) => {
            const p = child.data;
            const createdUtc = p.created_utc || Math.floor(Date.now() / 1000);
            return {
              id: p.id,
              title: p.title,
              subreddit: p.subreddit_name_prefixed || `r/${p.subreddit}`,
              author: (p.author || 'reddit_user').replace(/^\/?u\//, ''),
              url: `https://www.reddit.com${p.permalink}`,
              platform: 'reddit',
              score: p.score || 100,
              numComments: p.num_comments || 10,
              num_comments: p.num_comments || 10,
              created_utc: createdUtc,
              thumbnail: p.thumbnail && p.thumbnail.startsWith('http') ? p.thumbnail : null,
              publishedAt: new Date(createdUtc * 1000).toISOString(),
            };
          });
        }
      }
    } catch (err: any) {
      console.warn('[REDDIT_JSON_WARN] Failed to fetch JSON:', err.message);
    }

    // 2. Fallback to RSS/Atom Feed (unblocked by Reddit WAF on VPS IPs)
    let rssUrl: string;
    if (finalQuery) {
      rssUrl = isGlobal
        ? `https://www.reddit.com/search.rss?q=${encodeURIComponent(finalQuery)}&sort=new&limit=100`
        : `https://www.reddit.com/r/${encodeURIComponent(cleanSubreddit)}/search.rss?q=${encodeURIComponent(finalQuery)}&sort=new&limit=100`;
    } else {
      rssUrl = `https://www.reddit.com/r/${encodeURIComponent(cleanSubreddit || 'popular')}/hot.rss?limit=100`;
    }

    try {
      const rssRes = await fetch(rssUrl, {
        headers: { 'User-Agent': userAgent || 'web:com.alfred.social:v1.0.0 (by /u/alfredjmgdev)' },
        signal: AbortSignal.timeout(5000),
      });

      if (rssRes.ok) {
        const xmlText = await rssRes.text();
        const rssPosts = this.parseRssFeed(xmlText);
        if (rssPosts.length > 0) {
          return rssPosts;
        }
      }
    } catch (err: any) {
      console.warn('[REDDIT_RSS_WARN] Failed to fetch RSS:', err.message);
    }

    return [];
  }

  private parseRssFeed(xmlText: string): any[] {
    const posts: any[] = [];
    const entryMatches = xmlText.match(/<entry>[\s\S]*?<\/entry>/g) || [];

    for (const entry of entryMatches) {
      const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/);
      const linkMatch = entry.match(/<link\s+href="([^"]+)"/);
      const authorMatch = entry.match(/<author>\s*<name>([^<]+)<\/name>/);
      const categoryMatch = entry.match(/category\s+term="([^"]+)"/);
      const updatedMatch = entry.match(/<updated>([^<]+)<\/updated>/);
      const idMatch = entry.match(/<id>([^<]+)<\/id>/);

      const title = titleMatch ? titleMatch[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') : 'Trending post';
      const link = linkMatch ? linkMatch[1] : '#';
      const rawAuthor = authorMatch ? authorMatch[1] : 'reddit_user';
      const author = rawAuthor.replace(/^\/?u\//, '');
      const subreddit = categoryMatch ? `r/${categoryMatch[1]}` : 'r/popular';
      const publishedAt = updatedMatch ? updatedMatch[1] : new Date().toISOString();
      const createdUtc = Math.floor(new Date(publishedAt).getTime() / 1000);
      const id = idMatch ? idMatch[1].replace(/^t3_/, '') : `rss-${Math.random().toString(36).substring(2, 9)}`;

      posts.push({
        id,
        title,
        subreddit,
        author,
        url: link,
        platform: 'reddit',
        score: 150,
        numComments: 15,
        num_comments: 15,
        created_utc: createdUtc,
        thumbnail: null,
        publishedAt,
      });
    }
    return posts;
  }

  async publishPost(body: { title: string; subreddit: string; text?: string; url?: string; kind?: 'self' | 'link' }) {
    const cleanSubreddit = body.subreddit.replace(/^r\//, '');
    const token = await this.getOAuthToken();
    const userAgent = process.env.REDDIT_USER_AGENT || 'web:com.alfred.social:v1.0.0 (by /u/alfredjmgdev)';

    if (!token) {
      await this.createLog({
        event_type: 'PUBLISH_POST_FAILED',
        subreddit: cleanSubreddit,
        status: 'ERROR',
        details: { reason: 'OAuth2 token required for publishing' },
      });
      return { success: false, error: 'OAuth2 token required for publishing to Reddit' };
    }

    try {
      const kind = body.kind || (body.url ? 'link' : 'self');
      const params = new URLSearchParams({
        api_type: 'json',
        sr: cleanSubreddit,
        title: body.title,
        kind,
      });

      if (kind === 'self' && body.text) {
        params.append('text', body.text);
      } else if (kind === 'link' && body.url) {
        params.append('url', body.url);
      }

      const res = await fetch('https://oauth.reddit.com/api/submit', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': userAgent,
        },
        body: params.toString(),
        signal: AbortSignal.timeout(6000),
      });

      if (res.ok) {
        const data = await res.json();
        const postData = data?.json?.data;
        await this.createLog({
          event_type: 'PUBLISH_POST',
          subreddit: cleanSubreddit,
          status: 'SUCCESS',
          details: postData || data,
        });
        return { success: true, platform: 'reddit', post: postData || data };
      }
    } catch (err: any) {
      console.error('Error publishing to Reddit API:', err.message);
      await this.createLog({
        event_type: 'PUBLISH_POST_FAILED',
        subreddit: cleanSubreddit,
        status: 'ERROR',
        details: { error: err.message },
      });
    }

    return { success: false, platform: 'reddit', error: 'Failed to publish post to Reddit' };
  }
}
