import { Builder } from 'flatbuffers';
import { SkeletonHeight, SkeletonHeightT } from 'solarxr-protocol';

/**
 * The generated pack skips a scalar equal to its default (false, 0), so turning a chatbox toggle
 * off or setting the floor to 0 never reached the server. This writes every scalar that is set,
 * defaults included. Force-defaults stays off for the message offset: with it on, a missing
 * message is written as offset 0 and the server's chatboxMessage() read throws.
 */
export class ForcedSkeletonHeightT extends SkeletonHeightT {
  pack(builder: Builder) {
    const message =
      this.chatboxMessage !== null ? builder.createString(this.chatboxMessage) : 0;
    SkeletonHeight.startSkeletonHeight(builder);
    builder.forceDefaults(true);
    try {
      if (this.hmdHeight !== null) SkeletonHeight.addHmdHeight(builder, this.hmdHeight);
      if (this.floorHeight !== null)
        SkeletonHeight.addFloorHeight(builder, this.floorHeight);
      if (this.oscRate !== null) SkeletonHeight.addOscRate(builder, this.oscRate);
      if (this.chatboxEnabled !== null)
        SkeletonHeight.addChatboxEnabled(builder, this.chatboxEnabled);
      if (this.chatboxTrigger !== null)
        SkeletonHeight.addChatboxTrigger(builder, this.chatboxTrigger);
      if (this.chatboxOnly !== null)
        SkeletonHeight.addChatboxOnly(builder, this.chatboxOnly);
    } finally {
      builder.forceDefaults(false);
    }
    if (message) SkeletonHeight.addChatboxMessage(builder, message);
    return SkeletonHeight.endSkeletonHeight(builder);
  }
}
