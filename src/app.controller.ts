import { Controller, Get, Post, Body, Query, Param } from '@nestjs/common';
import { AppService } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get('health')
  getHealth() {
    return this.appService.getHealth();
  }

  @Get('logs')
  getLogs() {
    return this.appService.getLogs();
  }

  @Post('logs')
  createLog(@Body() body: any) {
    return this.appService.createLog(body);
  }

  @Get('hot')
  getHot(@Query('subreddit') subreddit?: string, @Query('q') query?: string, @Query('lang') lang?: string) {
    return this.appService.getHotPosts(subreddit || 'popular', query, lang);
  }

  @Get('trending')
  getTrending(@Query('subreddit') subreddit?: string, @Query('q') query?: string, @Query('lang') lang?: string) {
    return this.appService.getHotPosts(subreddit || 'popular', query, lang);
  }

  @Get('r/:subreddit')
  getSubredditHot(@Param('subreddit') subreddit: string, @Query('lang') lang?: string) {
    return this.appService.getHotPosts(subreddit, undefined, lang);
  }

  @Get('search')
  searchReddit(@Query('q') query: string, @Query('lang') lang?: string) {
    return this.appService.getHotPosts('popular', query, lang);
  }

  @Post('publish')
  publishPost(@Body() body: { title: string; subreddit: string; text?: string; url?: string; kind?: 'self' | 'link' }) {
    return this.appService.publishPost(body);
  }
}
