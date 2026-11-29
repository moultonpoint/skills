"""Use the standard-library transport without cookies in this yt-dlp process."""
from yt_dlp.cookies import YoutubeDLCookieJar
from yt_dlp.networking._urllib import UrllibRH
from yt_dlp.networking.common import RequestDirector
from yt_dlp.postprocessor.common import PostProcessor


def discard(*args, **kwargs):
    pass


def prepare_headers(self, request, headers):
    for header in ("Cookie", "Authorization"):
        headers.pop(header, None)


def use_default_cookie_jar(send):
    def request(self, req):
        req.extensions.pop("impersonate", None)
        req.extensions.pop("cookiejar", None)
        return send(self, req)

    return request


class AnalyzeStrictCookiesPP(PostProcessor):
    def __init__(self, downloader=None):
        super().__init__(downloader)
        YoutubeDLCookieJar.set_cookie = discard
        YoutubeDLCookieJar.extract_cookies = discard
        YoutubeDLCookieJar.add_cookie_header = discard

        # urllib uses the disabled cookie jar even when a response redirects.
        RequestDirector._get_handlers = lambda director, request: [director.handlers["Urllib"]]
        RequestDirector.send = use_default_cookie_jar(RequestDirector.send)
        UrllibRH._prepare_headers = prepare_headers

    def run(self, info):
        return [], info
