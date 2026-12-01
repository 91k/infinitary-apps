import twitterText from "twitter-text";

export function xTextWeight(text: string): number {
  return twitterText.parseTweet(text).weightedLength;
}
